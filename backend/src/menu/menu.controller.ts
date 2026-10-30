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

    const extension: Array<Record<string, unknown>> = [
      { url: MENU_EXT.date, valueDate: date },
      { url: MENU_EXT.meal, valueCode: meal },
      { url: MENU_EXT.dish, valueString: dish },
      { url: MENU_EXT.dietType, valueCode: dietType },
    ];

    const resource = {
      resourceType: 'Basic',
      meta: { profile: [MENU_PROFILE] },
      identifier: [{ system: MENU_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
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
    // 冪等/完整性：比對材料簽章。replay 內容不同→409；新建不符→完整性失敗。
    if (!this.materialEqual(authorized, prepared)) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-MENU-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'menu readback integrity mismatch');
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

  private signature(resource: FhirResource): string {
    const ext = (resource as { extension?: Array<{ url?: unknown; valueString?: unknown; valueCode?: unknown; valueDate?: unknown }> }).extension ?? [];
    const pick = (url: string) => {
      const e = ext.find((x) => x.url === url);
      if (!e) return null;
      return e.valueString ?? e.valueCode ?? e.valueDate ?? null;
    };
    return JSON.stringify([pick(MENU_EXT.date), pick(MENU_EXT.meal), pick(MENU_EXT.dish), pick(MENU_EXT.dietType)]);
  }

  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.signature(a) === this.signature(b);
  }
}
