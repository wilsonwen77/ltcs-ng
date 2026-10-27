import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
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
import { NHI_DRUG_CODE_SYSTEM } from '../medication/medication.contract';
import { MedicationMasterService } from '../medication/medication-master.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';

export const MEDICATION_STATEMENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationStatement';
export const MEDICATION_STATEMENT_DEDUPE_SYSTEM =
  'https://ltcs-ng.tw/fhir/medication-statement-active-dedupe';

interface SubmitMedicationStatementBody {
  patientId?: unknown;
  nhiCode?: unknown;
}

@Controller('medication/statements')
@UseGuards(SmartAuthGuard)
export class MedicationStatementController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
    private readonly medicationMaster: MedicationMasterService,
  ) {}

  @Post()
  async createActive(
    @Req() req: Request,
    @Body() body: SubmitMedicationStatementBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'c');

    const patientId = this.patientId(body?.patientId);
    const nhiCode = this.nhiCode(body?.nhiCode);
    if (!this.medicationMaster.isReady()) {
      throw new ServiceUnavailableException({
        code: 'LTCS-MED-503-MASTER-UNAVAILABLE',
        message: '藥品主檔尚未就緒，拒絕建立用藥紀錄',
      });
    }
    const drug = this.medicationMaster.getByCode(nhiCode);
    if (!drug) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-UNKNOWN-NHI-CODE',
        message: '健保藥品碼不存在或目前未生效',
      });
    }
    const coding = [{
      system: NHI_DRUG_CODE_SYSTEM,
      code: nhiCode,
      ...(typeof drug.nameZh === 'string' && drug.nameZh.trim() ? { display: drug.nameZh.trim() } : {}),
    }];

    // POST 前先由目前 tenant partition 讀回真 Patient；不存在、未標租戶、跨租戶皆 fail-closed。
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    // 伺服器衍生 opaque 去重鍵：caller 無法用自訂 id/identifier 竄改去重邊界。
    const dedupe = createHash('sha256')
      .update(`${ctx.tenant}\u0000${patientId}\u0000${nhiCode}`)
      .digest('hex');
    const resource = {
      resourceType: 'MedicationStatement',
      meta: { profile: [MEDICATION_STATEMENT_PROFILE] },
      identifier: [{ system: MEDICATION_STATEMENT_DEDUPE_SYSTEM, value: dedupe }],
      status: 'active',
      subject: { reference: `Patient/${patientId}` },
      medicationCodeableConcept: { coding },
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${MEDICATION_STATEMENT_DEDUPE_SYSTEM}|${dedupe}`
      + `&status=active&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'MedicationStatement',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new ServiceUnavailableException({
        code: 'LTCS-MED-503-READBACK-ID-MISSING',
        message: '用藥紀錄寫入結果缺少可驗證的識別碼',
      });
    }

    // 不信任 conditional-create 的回傳內容；以實際落地 id 再讀一次，才回覆前端成功。
    const readback = await this.fhir.read(ctx.tenant, 'MedicationStatement', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    this.assertReadback(authorized, patientId, nhiCode, dedupe);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 列個案「現有 active」MedicationStatement（唯讀；供前端「個案在用優先」與用藥史）。
   * 隔離：讀回本租戶 Patient→enforce 租戶 +（patient-scope 時）compartment；search 帶租戶 _security；
   *       出口再逐筆 enforce 租戶/病人，且嚴格只收 subject=本病人、status=active（HAPI 層 B1 為 pre-commit 後盾）。
   * 唯讀：只要求 MedicationStatement.r + Patient.r（不要 .c）。ETag：以 id+versionId 集合弱雜湊，If-None-Match 命中→304。
   * 路徑＝GET /medication/statements/active（3 段，結構性避開 MedicationController 的 @Get(':nhiCode')＝/medication/{1段} 貪婪碰撞）。
   */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] } | undefined> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'r');
    const patientId = this.patientId(patientIdRaw);

    // patient-scope：只能列「本 launch patient」。明確前置擋——否則查他病人即使回空清單，仍洩漏其
    // 「存在且 0 筆」資訊（Patient 資源本身無 subject ref，不能只靠 enforcePatientScope 捕捉身分）。
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      if (patientId !== ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
      }
    }

    // 讀回病人：enforce 租戶 +（patient-scope）compartment——與 create 同一把關，杜絕跨租戶/跨病人列舉。
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    // 查本租戶 partition 內該病人 active MedicationStatement。
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'MedicationStatement', {
      subject: `Patient/${patientId}`,
      status: 'active',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    // 出口逐筆 enforce 租戶 +（patient-scope）病人；任一跨租戶/跨病人 → 403（C-01 縱深）。
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    }
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as (FhirResource & { status?: unknown; subject?: { reference?: unknown } }) | undefined;
      if (!r || r.resourceType !== 'MedicationStatement') continue;
      if (r.status !== 'active') continue; // 嚴格：只回 active
      if (r.subject?.reference !== `Patient/${patientId}`) continue; // 嚴格：只回本病人
      entries.push(r);
    }

    // 弱 ETag：id+versionId 集合（排序後）雜湊；內容未變則 304，供前端快取「個案在用」。
    const fingerprint = entries
      .map((r) => `${String((r as { id?: unknown }).id)}:${String((r as { meta?: { versionId?: unknown } }).meta?.versionId ?? '')}`)
      .sort()
      .join('|');
    const etag = `W/"${createHash('sha256').update(`${ctx.tenant}\u0000${patientId}\u0000${fingerprint}`).digest('hex').slice(0, 32)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache, private');
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.status(304);
      return undefined;
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new BadRequestException('invalid patientId');
    }
    return id;
  }

  private nhiCode(value: unknown): string {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new BadRequestException('invalid nhiCode');
    return code;
  }

  private assertReadback(resource: FhirResource, patientId: string, nhiCode: string, dedupe: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some(
      (item) => item.system === MEDICATION_STATEMENT_DEDUPE_SYSTEM && item.value === dedupe,
    );
    const codeOk = row.medicationCodeableConcept?.coding?.some(
      (item) => item.system === NHI_DRUG_CODE_SYSTEM && item.code === nhiCode,
    );
    if (
      row.resourceType !== 'MedicationStatement'
      || row.status !== 'active'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'conditional create readback mismatch');
    }
  }
}
