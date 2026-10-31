import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  MENU_CODE,
  MENU_CODE_SYSTEM,
  MENU_DIET_TYPES,
  MENU_DISH_MAX,
  MENU_EXT,
  MENU_IDEMPOTENCY_SYSTEM,
  MENU_MEALS,
  MENU_PROFILE,
  MENU_REQUEST_FP_SYSTEM,
  MenuDietType,
  MenuMeal,
  SubmitMenuBody,
} from './menu.contract';

/**
 * 菜單排程 API（FHIR Basic/LtcsMenu）。機構層每日菜單管理。
 * 租戶隔離（write-pipeline 蓋租戶標籤）、非病人隔離、Idempotency-Key 重放、readback。
 * user 層可用（機構伙食），不涉病人範圍 → patient 層一律 403。
 */
@Controller('menu-items')
@UseGuards(SmartAuthGuard)
export class MenuController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createMenu(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitMenuBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const date = this.date(body?.date);
    const meal = this.meal(body?.meal);
    const dish = this.requiredText(body?.dish, 'dish', MENU_DISH_MAX);
    const dietType = this.dietType(body?.dietType);
    // 🔴 請求指紋（prepare 去識別前的原始客戶端內容）：供同 key 重放內容比對（去識別碰撞不影響）。
    const requestFp = createHash('sha256').update(JSON.stringify([date, meal, dish, dietType])).digest('hex');

    const extension: Array<Record<string, unknown>> = [
      { url: MENU_EXT.date, valueDate: date },
      { url: MENU_EXT.meal, valueCode: meal },
      { url: MENU_EXT.dish, valueString: dish },
      { url: MENU_EXT.dietType, valueCode: dietType },
    ];

    const resource = {
      resourceType: 'Basic',
      meta: { profile: [MENU_PROFILE] },
      identifier: [
        { system: MENU_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        { system: MENU_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      code: { coding: [{ system: MENU_CODE_SYSTEM, code: MENU_CODE }], text: '菜單' },
      created: new Date().toISOString().slice(0, 10),
      extension,
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${MENU_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Basic', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'menu 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Basic', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    this.assertIdentity(authorized, idempotencyKey);
    // 🔴 冪等：以客戶端原始請求指紋比對（去識別碰撞不影響）。replay 指紋不同→409；新建不符→完整性失敗。
    const storedFp = this.storedFingerprint(authorized);
    if (storedFp !== requestFp) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-MENU-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'menu readback integrity mismatch');
    }
    // 🔴 落地完整性：整資源 canonical 比對（含 created；防下游保留指紋卻竄改任何材料欄位，
    //   含型別替換 valueDate↔valueString）。expected＝prepared；replay 時以落地 created 中和
    //   （跨午夜重放其 server 日期可能不同、不應誤判）；created 竄改在新建路徑可被擋。
    const expected = JSON.parse(JSON.stringify(prepared)) as Record<string, unknown>;
    if (!created) {
      expected.created = (authorized as { created?: unknown }).created;
    }
    if (!this.materialEqual(authorized, expected as unknown as FhirResource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'menu readback material mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列本租戶菜單（唯讀；user-scope；全量分頁；嚴格只回本租戶菜單碼）。 */
  @Get()
  async listMenu(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.isMenu(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  private isMenu(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === MENU_CODE_SYSTEM && c.code === MENU_CODE);
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private rejectPatientScope(ctx: SmartContext): void {
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'menu is not available to patient-scope');
    }
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('menu requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private meal(value: unknown): MenuMeal {
    if (typeof value !== 'string' || !MENU_MEALS.includes(value as MenuMeal)) {
      throw new BadRequestException('invalid meal (餐別白名單外)');
    }
    return value as MenuMeal;
  }

  private dietType(value: unknown): MenuDietType {
    if (typeof value !== 'string' || !MENU_DIET_TYPES.includes(value as MenuDietType)) {
      throw new BadRequestException('invalid dietType (飲食型態白名單外)');
    }
    return value as MenuDietType;
  }

  private date(value: unknown): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException('invalid date (YYYY-MM-DD)');
    }
    const [y, m, d] = value.split('-').map((s) => parseInt(s, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      throw new BadRequestException('invalid date (不存在的日期)');
    }
    return value;
  }

  private requiredText(value: unknown, label: string, max: number): string {
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') throw new BadRequestException(`${label} is required`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private assertIdentity(resource: FhirResource, idempotencyKey: string): void {
    const row = resource as FhirResource & { identifier?: Array<{ system?: unknown; value?: unknown }> };
    const identifierOk = row.identifier?.some((i) => i.system === MENU_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (row.resourceType !== 'Basic' || !identifierOk || !this.isMenu(resource)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'menu identity mismatch');
    }
  }

  /** 取已落地資源的請求指紋 identifier 值；缺回空字串（視為不符）。 */
  private storedFingerprint(resource: FhirResource): string {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === MENU_REQUEST_FP_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /**
   * 落地材料正規化：整資源比對（而非有損四欄簽章），結構杜絕覆蓋缺口與型別替換繞過。
   * 去除真正伺服器生成者（id、created、meta.versionId/lastUpdated）；保留 meta.profile/security。
   * 以鍵遞迴排序正規化，陣列保留順序。
   */
  private materialCanonical(resource: FhirResource): string {
    const clone = JSON.parse(JSON.stringify(resource)) as Record<string, unknown>;
    delete clone.id; // 伺服器指派；created 保留於比對（竄改須偵測），replay 由呼叫端以落地值中和
    if (clone.meta && typeof clone.meta === 'object') {
      const meta = clone.meta as Record<string, unknown>;
      delete meta.versionId;
      delete meta.lastUpdated;
      delete meta.source; // 🔴 真 HAPI 自動加 meta.source（伺服器生成、與 id/versionId/lastUpdated 同類）；不 strip 會誤判 material mismatch→403（integration.hapi 實證 LTCS-AUTHZ-014）
    }
    return this.canonicalize(clone);
  }

  private canonicalize(node: unknown): string {
    if (node === null || typeof node !== 'object') return JSON.stringify(node);
    if (Array.isArray(node)) return `[${node.map((n) => this.canonicalize(n)).join(',')}]`;
    const obj = node as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${this.canonicalize(obj[k])}`).join(',')}}`;
  }

  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.materialCanonical(a) === this.materialCanonical(b);
  }
}
