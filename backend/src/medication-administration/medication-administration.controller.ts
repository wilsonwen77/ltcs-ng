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
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier, rawString } from '../common/idempotency-fingerprint';
import { NHI_DRUG_CODE_SYSTEM } from '../medication/medication.contract';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  ADMINISTRATION_STATUSES,
  AdministrationStatus,
  MEDICATION_ADMINISTRATION_IDEMPOTENCY_SYSTEM,
  MEDICATION_ADMINISTRATION_PROFILE,
  SubmitAdministrationBody,
} from './medication-administration.contract';

/**
 * 給藥 API（eMAR，MedicationAdministration）。L 級用藥安全：每筆給藥綁開藥醫囑並伺服器驗
 * 五對之「對人＋對藥」（不符即擋），記劑量/途徑/時間/給藥者/狀態/未給藥原因；病人+租戶隔離+readback。
 */
@Controller('medication/administrations')
@UseGuards(SmartAuthGuard)
export class MedicationAdministrationController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async administer(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitAdministrationBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationRequest', 'r');
    this.requireScope(ctx, 'MedicationAdministration', 'r');
    this.requireScope(ctx, 'MedicationAdministration', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const requestId = this.fhirId(body?.medicationRequestId, 'medicationRequestId');
    const nhiCode = this.nhiCode(body?.nhiCode);
    const status = this.status(body?.status);
    const notGivenReason = this.notGivenReason(body?.notGivenReason, status);
    const dose = this.optionalText(body?.dose, 'dose', 200);
    const route = this.optionalText(body?.route, 'route', 100);
    const performedDateTime = this.performedDateTime(body?.performedDateTime);
    const performerId = this.optionalId(body?.performerId, 'performerId');
    const note = this.optionalText(body?.note, 'note', 1000);
    // 🔴 完整內容指紋：同鍵換 dose/route/effectiveDateTime/performer/note/status 等任一欄＝不同內容。
    const fingerprint = contentFingerprint({
      patientId, requestId, nhiCode, status, notGivenReason, dose, route,
      performedDateTime: rawString(body?.performedDateTime), performerId, note,
    });

    // 讀回病人：租戶 +（patient-scope）compartment 把關。
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    // 讀回開藥醫囑（同租戶+病人把關），作五對綁定來源。
    const order = await this.fhir.read(ctx.tenant, 'MedicationRequest', requestId);
    const authorizedOrder = this.tenantAuthz.enforce(order, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorizedOrder, ctx.patient);
    }
    if (authorizedOrder.resourceType !== 'MedicationRequest' || authorizedOrder.id !== requestId) {
      throw new BadRequestException({ code: 'LTCS-MEDADM-400-ORDER-NOT-FOUND', message: '找不到對應的開藥醫囑' });
    }
    // 五對「對人」：醫囑對象須＝給藥對象。
    const orderSubject = (authorizedOrder as { subject?: { reference?: unknown } }).subject?.reference;
    if (orderSubject !== `Patient/${patientId}`) {
      throw new BadRequestException({ code: 'LTCS-MEDADM-400-PATIENT-MISMATCH', message: '給藥對象與醫囑病人不一致（對人失敗）' });
    }
    // 五對「對藥」：實際給的健保碼須＝醫囑的藥。
    const orderCode = this.orderNhiCode(authorizedOrder);
    if (!orderCode) {
      throw new BadRequestException({ code: 'LTCS-MEDADM-400-ORDER-NO-DRUG', message: '醫囑無可核對的健保藥碼' });
    }
    if (orderCode !== nhiCode) {
      throw new BadRequestException({ code: 'LTCS-MEDADM-400-DRUG-MISMATCH', message: '實際給藥與醫囑藥品不一致（對藥失敗）' });
    }

    const resource = {
      resourceType: 'MedicationAdministration',
      meta: { profile: [MEDICATION_ADMINISTRATION_PROFILE] },
      identifier: [{ system: MEDICATION_ADMINISTRATION_IDEMPOTENCY_SYSTEM, value: idempotencyKey }, fingerprintIdentifier(fingerprint)],
      status,
      medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: nhiCode }] },
      subject: { reference: `Patient/${patientId}` },
      request: { reference: `MedicationRequest/${requestId}` },
      effectiveDateTime: performedDateTime,
      ...(performerId ? { performer: [{ actor: { reference: `Practitioner/${performerId}` } }] } : {}),
      ...(dose || route ? { dosage: { ...(dose ? { text: dose } : {}), ...(route ? { route: { text: route } } : {}) } } : {}),
      ...(status === 'not-done' ? { statusReason: [{ text: notGivenReason as string }] } : {}),
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${MEDICATION_ADMINISTRATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'MedicationAdministration',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, '給藥寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'MedicationAdministration', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!created) assertIdempotentContentMatch(authorized, fingerprint, 'LTCS-MEDADM-409-IDEMPOTENCY-CONFLICT', 'LTCS-MEDADM-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(authorized, patientId, nhiCode, requestId, status, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案給藥紀錄（唯讀；嚴格只回本病人）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'MedicationAdministration', 'r');
    const patientId = this.patientId(patientIdRaw);

    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (patientId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient!);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'MedicationAdministration', {
      subject: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as (FhirResource & { subject?: { reference?: unknown } }) | undefined;
      if (!r || r.resourceType !== 'MedicationAdministration') continue;
      if (r.subject?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private orderNhiCode(order: FhirResource): string | null {
    const codings = (order as { medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> } })
      .medicationCodeableConcept?.coding;
    for (const c of codings ?? []) {
      if (c.system === NHI_DRUG_CODE_SYSTEM && typeof c.code === 'string' && c.code.trim() !== '') return c.code.trim();
    }
    return null;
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
    if (key === '') throw new BadRequestException('administration requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private nhiCode(value: unknown): string {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(code)) throw new BadRequestException('invalid nhiCode');
    return code;
  }

  private status(value: unknown): AdministrationStatus {
    if (typeof value !== 'string' || !ADMINISTRATION_STATUSES.includes(value as AdministrationStatus)) {
      throw new BadRequestException('invalid status (completed | not-done)');
    }
    return value as AdministrationStatus;
  }

  private notGivenReason(value: unknown, status: AdministrationStatus): string | null {
    if (status !== 'not-done') return null;
    const r = typeof value === 'string' ? value.trim() : '';
    if (r === '' || r.length > 500) throw new BadRequestException('not-done 需附未給藥原因（notGivenReason）');
    return r;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private performedDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid performedDateTime');
    return value;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private assertReadback(resource: FhirResource, patientId: string, nhiCode: string, requestId: string, status: AdministrationStatus, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      request?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some((i) => i.system === MEDICATION_ADMINISTRATION_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const codeOk = row.medicationCodeableConcept?.coding?.some((c) => c.system === NHI_DRUG_CODE_SYSTEM && c.code === nhiCode);
    if (
      row.resourceType !== 'MedicationAdministration'
      || row.status !== status
      || row.subject?.reference !== `Patient/${patientId}`
      || row.request?.reference !== `MedicationRequest/${requestId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'administration readback mismatch');
    }
  }
}
