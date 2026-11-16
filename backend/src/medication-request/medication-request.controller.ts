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
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier } from '../common/idempotency-fingerprint';
import { NHI_DRUG_CODE_SYSTEM } from '../medication/medication.contract';
import { MedicationMasterService } from '../medication/medication-master.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  MEDICATION_REQUEST_CARE_TYPES,
  MEDICATION_REQUEST_CARE_TYPE_SYSTEM,
  MEDICATION_REQUEST_IDEMPOTENCY_SYSTEM,
  MEDICATION_REQUEST_PROFILE,
  MedicationRequestCareType,
  SubmitMedicationRequestBody,
} from './medication-request.contract';

/**
 * 開藥／醫囑 API（MedicationRequest）。隔離與 readback 比照 medication-statement；
 * 但同藥可合法重開，故以 Idempotency-Key（非內容）做重放保護，並帶 intent=order、authoredOn。
 */
@Controller('medication/requests')
@UseGuards(SmartAuthGuard)
export class MedicationRequestController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
    private readonly medicationMaster: MedicationMasterService,
  ) {}

  @Post()
  async createOrder(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitMedicationRequestBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationRequest', 'r');
    this.requireScope(ctx, 'MedicationRequest', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const nhiCode = this.nhiCode(body?.nhiCode);
    const careType = this.careType(body?.careType);
    const requesterId = this.optionalId(body?.requesterId, 'requesterId');
    const dosageText = this.optionalDosage(body?.dosageText);
    // 🔴 完整內容指紋：同鍵換 careType/requester/dosage/藥碼 任一欄＝不同內容。
    const fingerprint = contentFingerprint({ patientId, nhiCode, careType, requesterId, dosageText });

    if (!this.medicationMaster.isReady()) {
      throw new ServiceUnavailableException({
        code: 'LTCS-MEDREQ-503-MASTER-UNAVAILABLE',
        message: '藥品主檔尚未就緒，拒絕建立開藥醫囑',
      });
    }
    const drug = this.medicationMaster.getByCode(nhiCode);
    if (!drug) {
      throw new BadRequestException({
        code: 'LTCS-MEDREQ-400-UNKNOWN-NHI-CODE',
        message: '健保藥品碼不存在或目前未生效',
      });
    }
    const coding = [{
      system: NHI_DRUG_CODE_SYSTEM,
      code: nhiCode,
      ...(typeof drug.nameZh === 'string' && drug.nameZh.trim() ? { display: drug.nameZh.trim() } : {}),
    }];

    // 建立前先由目前 tenant partition 讀回真 Patient；不存在／未標租戶／跨租戶皆 fail-closed。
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

    const resource = {
      resourceType: 'MedicationRequest',
      meta: { profile: [MEDICATION_REQUEST_PROFILE] },
      identifier: [{ system: MEDICATION_REQUEST_IDEMPOTENCY_SYSTEM, value: idempotencyKey }, fingerprintIdentifier(fingerprint)],
      status: 'active',
      intent: 'order',
      subject: { reference: `Patient/${patientId}` },
      medicationCodeableConcept: { coding },
      authoredOn: new Date().toISOString(),
      ...(careType ? { category: [{ coding: [{ system: MEDICATION_REQUEST_CARE_TYPE_SYSTEM, code: careType }] }] } : {}),
      ...(requesterId ? { requester: { reference: `Practitioner/${requesterId}` } } : {}),
      ...(dosageText ? { dosageInstruction: [{ text: dosageText }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${MEDICATION_REQUEST_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'MedicationRequest',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new ServiceUnavailableException({
        code: 'LTCS-MEDREQ-503-READBACK-ID-MISSING',
        message: '開藥醫囑寫入結果缺少可驗證的識別碼',
      });
    }

    // 不信任 conditional-create 回傳；以落地 id 再讀一次驗證才回成功。
    const readback = await this.fhir.read(ctx.tenant, 'MedicationRequest', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!created) assertIdempotentContentMatch(authorized, fingerprint, 'LTCS-MEDREQ-409-IDEMPOTENCY-CONFLICT', 'LTCS-MEDREQ-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(authorized, patientId, nhiCode, idempotencyKey, careType, requesterId, dosageText);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案現有 active 開藥醫囑（唯讀；隔離同 create，嚴格只收 subject=本病人、status=active）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] } | undefined> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationRequest', 'r');
    const patientId = this.patientId(patientIdRaw);

    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      }
      if (patientId !== ctx.patient) {
        throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
      }
    }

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

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'MedicationRequest', {
      subject: `Patient/${patientId}`,
      status: 'active',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    }
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as (FhirResource & { status?: unknown; subject?: { reference?: unknown } }) | undefined;
      if (!r || r.resourceType !== 'MedicationRequest') continue;
      if (r.status !== 'active') continue;
      if (r.subject?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
    }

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

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') {
      throw new BadRequestException('medication request requires non-empty Idempotency-Key header');
    }
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) {
      throw new BadRequestException('Idempotency-Key has invalid characters');
    }
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new BadRequestException('invalid patientId');
    }
    return id;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new BadRequestException(`invalid ${label}`);
    }
    return id;
  }

  private optionalDosage(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException('invalid dosageText');
    const text = value.trim();
    if (text === '') return null;
    if (text.length > 1000) throw new BadRequestException('dosageText too long');
    return text;
  }

  private nhiCode(value: unknown): string {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new BadRequestException('invalid nhiCode');
    return code;
  }

  private careType(value: unknown): MedicationRequestCareType | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !MEDICATION_REQUEST_CARE_TYPES.includes(value as MedicationRequestCareType)) {
      throw new BadRequestException('invalid careType (nursing-care | pharmacist-care)');
    }
    return value as MedicationRequestCareType;
  }

  private assertReadback(
    resource: FhirResource,
    patientId: string,
    nhiCode: string,
    idempotencyKey: string,
    careType: MedicationRequestCareType | null,
    requesterId: string | null,
    dosageText: string | null,
  ): void {
    const row = resource as FhirResource & {
      status?: unknown;
      intent?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      category?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
      requester?: { reference?: unknown };
      dosageInstruction?: Array<{ text?: unknown }>;
    };
    const identifierOk = row.identifier?.some(
      (item) => item.system === MEDICATION_REQUEST_IDEMPOTENCY_SYSTEM && item.value === idempotencyKey,
    );
    const codeOk = row.medicationCodeableConcept?.coding?.some(
      (item) => item.system === NHI_DRUG_CODE_SYSTEM && item.code === nhiCode,
    );
    // 選填欄位：若請求有帶，落地筆須同步帶且一致（補驗 careType/requester/dosage，防落地掉欄）。
    const careTypeOk = careType === null
      || !!row.category?.some((cat) => cat.coding?.some((c) => c.system === MEDICATION_REQUEST_CARE_TYPE_SYSTEM && c.code === careType));
    const requesterOk = requesterId === null || row.requester?.reference === `Practitioner/${requesterId}`;
    const dosageOk = dosageText === null || !!row.dosageInstruction?.some((d) => d.text === dosageText);
    if (
      row.resourceType !== 'MedicationRequest'
      || row.status !== 'active'
      || row.intent !== 'order'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
      || !careTypeOk
      || !requesterOk
      || !dosageOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'conditional create readback mismatch');
    }
  }
}
