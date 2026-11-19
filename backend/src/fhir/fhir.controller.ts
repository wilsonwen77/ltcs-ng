import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { scopesAllow, hasPatientScope } from '../auth/scope';
import { FhirResource } from '../tenant/tenant-authz.service';
import { TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from './write-pipeline.service';
import { FHIR_CLIENT, FhirQuery, IFhirClient } from './fhir-client.service';
import { EncryptTransformService } from '../deid/encrypt-transform.service';
import { PiiUnmaskService } from '../deid/pii-unmask.service';
import { PII_FIELD_POLICY } from '../deid/pii-policy';

/**
 * HAPI FHIR 代理控制器 (示範 C-01)。
 * 每個端點：SMART 守門 (guard) → scope 檢查 → 代理 HAPI → 租戶逐物件授權 (fail-closed)。
 * 示範「帶 A 租戶 token 取 B 租戶資料 → 403」。
 */
@Controller('fhir')
@UseGuards(SmartAuthGuard)
export class FhirController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
    private readonly encryptTransform: EncryptTransformService,
    private readonly piiUnmask: PiiUnmaskService,
  ) {}

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireScope(
    ctx: SmartContext,
    resourceType: string,
    op: 'c' | 'r' | 'u' | 'd' | 's',
  ): void {
    if (!scopesAllow(ctx.scopes, resourceType, op)) {
      throw new AuthzForbiddenException(
        AuthzCode.INSUFFICIENT_SCOPE,
        `need ${resourceType}.${op}`,
      );
    }
  }

  /**
   * 統一出口授權：先租戶逐物件 (C-01)，若為 patient-level token 再綁定 launch patient (C-02)。
   * patient-level 但缺 patient context 一律拒 (理論上 token 驗證已擋，這裡再防一層)。
   */
  private enforce(ctx: SmartContext, payload: FhirResource): FhirResource {
    const out = this.tenantAuthz.enforce(payload, ctx.tenant);
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      return this.tenantAuthz.enforcePatientScope(out, ctx.patient);
    }
    return out;
  }

  /**
   * 🔴 CR-18 讀路徑解密閘：read/search/history 回應，逐 PII 欄位問 pii-unmask 授權——
   * 授權（被指派＋本租戶＋(patient-scope 本住民 / user-level 服務關係)）→ 解密見原值，否則遮罩（預設）。
   * F2：先 deep clone，絕不就地改寫持久化/快取物件（防回寫明文/毀密文）。
   * F3：逐資源帶「該資源所屬住民」問授權（Bundle 內不同住民各自判定）。
   * F4：authorize 不拋（EncryptTransformService 內部另有兜底總函式）。
   * 只用於讀出口（GET read/search/history）；create/update 回應不解密（保持密文）。
   */
  private decryptForRead(ctx: SmartContext, payload: FhirResource): FhirResource {
    const clone = JSON.parse(JSON.stringify(payload)) as FhirResource;
    this.encryptTransform.decryptResourcePii(clone, PII_FIELD_POLICY, (args) =>
      this.piiUnmask.authorizeUnmask(ctx, {
        patient: this.resolvePatientId(args.ownerResource),
        field: args.field,
      }).allowed,
    );
    return clone;
  }

  /** 取某資源所屬住民 id（Patient→自身 id；否則 patient/subject/for 參照尾段）。無法解析→undefined（→遮罩，fail-closed）。 */
  private resolvePatientId(resource: unknown): string | undefined {
    if (!resource || typeof resource !== 'object') return undefined;
    const r = resource as Record<string, { reference?: unknown } | unknown>;
    if ((r as { resourceType?: unknown }).resourceType === 'Patient' && typeof (r as { id?: unknown }).id === 'string') {
      return (r as { id: string }).id;
    }
    const refOf = (v: unknown): string | undefined =>
      v && typeof v === 'object' && typeof (v as { reference?: unknown }).reference === 'string'
        ? ((v as { reference: string }).reference)
        : undefined;
    const ref = refOf(r.patient) ?? refOf((r as { subject?: unknown }).subject) ?? refOf((r as { for?: unknown }).for);
    if (!ref) return undefined;
    const m = ref.match(/Patient\/([^/?#]+)$/);
    return m ? m[1] : undefined;
  }

  /** 🔴 CR-18 匯出遮罩：對每行 NDJSON 資源套 maskResourcePii（policy 命中即遮、不解密、不暴露明文）。 */
  private maskNdjson(ndjson: string): string {
    return ndjson
      .split('\n')
      .map((line) => {
        const t = line.trim();
        if (!t) return line;
        let resource: unknown;
        try {
          resource = JSON.parse(t);
        } catch {
          return line;
        }
        this.encryptTransform.maskResourcePii(resource, PII_FIELD_POLICY);
        return JSON.stringify(resource);
      })
      .join('\n');
  }

  // ⚠️ 路由宣告順序 = Express 比對順序。2-segment 的字面量路由 ($export)
  // 必須宣告在泛用 read (:resourceType/:id) 之前，否則會被 read 吃掉 (已由測試抓到)。

  // ---- Gate#6 Bulk Data $export (system / type / group)：全走 async kick-off→poll→download，
  //      租戶 _security 過濾 + 逐行出口 enforce；patient-level token 一律不得批次匯出。 ----
  // ⚠️ 路由順序：字面 $export 路由須宣告在泛用 search(:resourceType)/read(:resourceType/:id) 之前，
  //    否則 '$export' 會被當 resourceType/id 吃掉。Express4 的 '$' 需用字元類 [$] 才比得中字面。

  /** system-level：GET /fhir/$export */
  @Get('([$]export)')
  @Header('Content-Type', 'application/fhir+ndjson')
  async exportSystem(@Req() req: Request, @Query() query: FhirQuery): Promise<string> {
    return this.doExport(this.ctx(req), '$export', '*', query);
  }

  /** group-level：GET /fhir/Group/:id/$export */
  @Get('Group/:id/([$]export)')
  @Header('Content-Type', 'application/fhir+ndjson')
  async exportGroup(@Req() req: Request, @Param('id') id: string, @Query() query: FhirQuery): Promise<string> {
    return this.doExport(this.ctx(req), `Group/${encodeURIComponent(id)}/$export`, '*', query);
  }

  /** type-level：GET /fhir/:resourceType/$export */
  @Get(':resourceType/([$]export)')
  @Header('Content-Type', 'application/fhir+ndjson')
  async export(@Req() req: Request, @Param('resourceType') resourceType: string, @Query() query: FhirQuery): Promise<string> {
    return this.doExport(this.ctx(req), `${resourceType}/$export`, resourceType, query);
  }

  /**
   * Bulk Data 匯出共用流程：scope 檢查(匯出需 's')、擋 patient-level 批次匯出、注租戶 _security 過濾、
   * async 匯出、逐行租戶 enforce(任一行跨租戶/未標 → 403，整份不外送)。
   * scopeResource='*' 用於 system/group (跨型別，需 *-scope)。
   */
  private async doExport(ctx: SmartContext, exportPath: string, scopeResource: string, query: FhirQuery): Promise<string> {
    this.requireScope(ctx, scopeResource, 's');
    // C-2：patient-level token 不得批次匯出 (無法逐病人安全界定 bulk)。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'patient-level scope cannot bulk $export');
    }
    const injected = this.withTenantFilter(query, ctx, scopeResource);
    const ndjson = await this.fhir.exportNdjson(ctx.tenant, exportPath, injected);
    // 🔴 CR-18：匯出一律遮罩 PII（policy 命中即遮、不解密、不暴露明文）；租戶 enforce 仍為權威。
    return this.maskNdjson(this.tenantAuthz.enforceNdjson(ndjson, ctx.tenant));
  }

  /** history：GET /fhir/:resourceType/:id/_history */
  @Get(':resourceType/:id/_history')
  async history(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Param('id') id: string,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 'r');
    const bundle = await this.fhir.history(ctx.tenant, resourceType, id);
    return this.decryptForRead(ctx, this.enforce(ctx, bundle));
  }

  /** read：GET /fhir/:resourceType/:id */
  @Get(':resourceType/:id')
  async read(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Param('id') id: string,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 'r');
    const resource = await this.fhir.read(ctx.tenant, resourceType, id);
    return this.decryptForRead(ctx, this.enforce(ctx, resource));
  }

  /**
   * search (含 chained / _include / _revinclude)：GET /fhir/:resourceType?...
   * 縱深防禦：注入 _security 租戶過濾讓 HAPI 先濾，回來仍逐物件複驗。
   */
  @Get(':resourceType')
  async search(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Query() query: FhirQuery,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 's');
    const injected = this.withTenantFilter(query, ctx, resourceType);
    const bundle = await this.fhir.search(ctx.tenant, resourceType, injected);
    return this.decryptForRead(ctx, this.enforce(ctx, bundle));
  }

  /** create：POST /fhir/:resourceType (Gate#4 寫入端租戶強制) */
  @Post(':resourceType')
  async create(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Body() body: FhirResource,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 'c');
    this.assertResourceType(resourceType, body);
    const prepared = this.prepareWrite(ctx, body);
    const created = await this.fhir.create(ctx.tenant, resourceType, prepared);
    return this.enforce(ctx, created);
  }

  /** update：PUT /fhir/:resourceType/:id (Gate#4 寫入端租戶強制) */
  @Put(':resourceType/:id')
  async update(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Param('id') id: string,
    @Body() body: FhirResource,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 'u');
    this.assertResourceType(resourceType, body);
    // 🔴 修正(Codex 模組審)：寫前先讀既有資源，確認屬本租戶(與病人範圍)，
    // 否則 A 可 PUT 覆蓋 B 的資源 id。既有不存在(新建式 update)則僅靠 stamp。
    const existing = await this.fhir.read(ctx.tenant, resourceType, id);
    if (existing && existing.resourceType !== 'OperationOutcome') {
      this.enforce(ctx, existing); // 既有資源須屬本租戶(+patient)，否則 403
    }
    const prepared = this.prepareWrite(ctx, body);
    const updated = await this.fhir.update(ctx.tenant, resourceType, id, prepared);
    return this.enforce(ctx, updated);
  }

  /** delete：DELETE /fhir/:resourceType/:id (讀先 enforce 歸屬，再刪；HAPI 版本化可復原)。 */
  @Delete(':resourceType/:id')
  async remove(
    @Req() req: Request,
    @Param('resourceType') resourceType: string,
    @Param('id') id: string,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, resourceType, 'd');
    // 讀先確認資源屬本租戶(+patient-scope)，否則 403——不得刪他租戶/他病人資源。
    const existing = await this.fhir.read(ctx.tenant, resourceType, id);
    this.enforce(ctx, existing);
    await this.fhir.delete(ctx.tenant, resourceType, id);
    return {
      resourceType: 'OperationOutcome',
      issue: [{ severity: 'information', code: 'informational', diagnostics: `deleted ${resourceType}/${id}` }],
    };
  }

  /**
   * 🔴 Critical(Codex)：body.resourceType 必須與 URL 型別一致(或缺省)。
   * 否則 client 可 POST /fhir/Practitioner 卻在 body 標 resourceType:Patient，
   * 使去識別/授權依錯誤型別處理(例：人員姓名亂碼被繞過)。缺省則補為 URL 型別。
   */
  private assertResourceType(resourceType: string, body: FhirResource): void {
    const bodyType = (body as Record<string, unknown>)?.resourceType;
    if (bodyType !== undefined && bodyType !== resourceType) {
      throw new AuthzForbiddenException(
        AuthzCode.CROSS_TENANT,
        `body resourceType '${String(bodyType)}' != URL '${resourceType}'`,
      );
    }
    if (body && typeof body === 'object') (body as Record<string, unknown>).resourceType = resourceType;
  }

  /**
   * 寫入前強制：伺服器蓋上可信租戶(拒客戶端換/加他租戶)；
   * patient-level token 寫入只能針對 launch patient。
   */
  private prepareWrite(ctx: SmartContext, body: FhirResource): FhirResource {
    // 去識別(M3) + 蓋租戶 + patient-scope 綁定，共用 WritePipelineService (與 ClaimsController 同一管線)。
    return this.writePipeline.prepare(ctx, body);
  }

  /** 縱深防禦：注入租戶 _security 過濾；patient-level 再注入病人過濾 (真正的門仍是出口 enforce)。 */
  private withTenantFilter(query: FhirQuery, ctx: SmartContext, resourceType: string): FhirQuery {
    const { key, value } = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const out: FhirQuery = { ...query, [key]: value };
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      // Patient 型別用 _id；其餘用 patient 參數 (HAPI 先濾，出口 enforce 為權威)。
      if (resourceType === 'Patient') out['_id'] = ctx.patient;
      else out['patient'] = `Patient/${ctx.patient}`;
    }
    return out;
  }
}
