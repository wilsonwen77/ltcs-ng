import {
  BadRequestException,
  Body,
  ConflictException,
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
export const MEDICATION_STATEMENT_ATTEMPT_SYSTEM =
  'https://fhir.ltcs-ng.tw/identifier/medication-statement-attempt';

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUSINESS_BODY_FIELDS = new Set(['patientId', 'nhiCode']);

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
    @Headers('idempotency-key') idempotencyKeyRaw: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'r');
    this.requireScope(ctx, 'MedicationStatement', 'c');

    this.assertBusinessBody(body);
    const attemptKey = this.attemptKey(idempotencyKeyRaw);
    const patientId = this.patientId(body.patientId);
    const nhiCode = this.nhiCode(body.nhiCode);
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

    // Attempt UUID 由 caller 每次新提交產生；去重邊界由 identifier + subject + tenant 三者共同限定。
    // UUID 本身不含病人或藥碼，不得用 body 的 identifier/subject/system 取代。
    const resource = {
      resourceType: 'MedicationStatement',
      meta: { profile: [MEDICATION_STATEMENT_PROFILE] },
      identifier: [{ system: MEDICATION_STATEMENT_ATTEMPT_SYSTEM, value: attemptKey }],
      status: 'active',
      subject: { reference: `Patient/${patientId}` },
      medicationCodeableConcept: { coding },
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const condition = new URLSearchParams();
    condition.set('identifier', `${MEDICATION_STATEMENT_ATTEMPT_SYSTEM}|${attemptKey}`);
    condition.set('subject', `Patient/${patientId}`);
    condition.set(sec.key, sec.value);
    const ifNoneExist = condition.toString();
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
    let authorized: FhirResource;
    try {
      authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
      if (hasPatientScope(ctx.scopes) && ctx.patient) {
        authorized = this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
      }
    } catch {
      throw this.readbackMismatch('tenant or patient authorization mismatch');
    }
    this.assertReadbackEnvelope(authorized, patientId, attemptKey);
    if (!this.hasExactNhiCode(authorized, nhiCode)) {
      if (!created) {
        throw new ConflictException({
          code: 'LTCS-MED-409-IDEMPOTENCY-CONFLICT',
          message: '同一 Idempotency-Key 已用於不同的用藥提交內容',
        });
      }
      throw this.readbackMismatch('medication code mismatch after create');
    }
    res.status(created ? 201 : 200);
    return { attemptId: attemptKey, created, resource: authorized };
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

  private assertBusinessBody(body: SubmitMedicationStatementBody | undefined): asserts body is SubmitMedicationStatementBody {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-BODY',
        message: '請提供 patientId 與 nhiCode 業務欄位',
      });
    }
    const unexpected = Object.keys(body).filter((key) => !BUSINESS_BODY_FIELDS.has(key));
    if (unexpected.length > 0) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-BODY-INJECTION',
        message: `不接受由 caller 指定的 FHIR 欄位: ${unexpected.join(', ')}`,
      });
    }
  }

  private attemptKey(value: unknown): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (!UUID_V4_PATTERN.test(key)) {
      throw new BadRequestException({
        code: 'LTCS-MED-400-IDEMPOTENCY-KEY',
        message: 'Idempotency-Key 必須是 UUID v4',
      });
    }
    return key.toLowerCase();
  }

  private assertReadbackEnvelope(resource: FhirResource, patientId: string, attemptKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const managedIdentifiers = row.identifier?.filter(
      (item) => item.system === MEDICATION_STATEMENT_ATTEMPT_SYSTEM,
    ) ?? [];
    const identifierOk = managedIdentifiers.length === 1 && managedIdentifiers[0].value === attemptKey;
    if (
      row.resourceType !== 'MedicationStatement'
      || row.status !== 'active'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
    ) {
      throw this.readbackMismatch('conditional create readback envelope mismatch');
    }
  }

  private hasExactNhiCode(resource: FhirResource, nhiCode: string): boolean {
    const coding = (resource as {
      medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    }).medicationCodeableConcept?.coding;
    const managedCoding = coding?.filter((item) => item.system === NHI_DRUG_CODE_SYSTEM) ?? [];
    return managedCoding.length === 1 && managedCoding[0].code === nhiCode;
  }

  private readbackMismatch(detail: string): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'LTCS-MED-503-READBACK-MISMATCH',
      message: `用藥紀錄落地回讀驗證失敗: ${detail}`,
    });
  }
}
