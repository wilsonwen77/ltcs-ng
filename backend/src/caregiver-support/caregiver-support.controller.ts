import { BadRequestException, Body, Controller, Get, Headers, Inject, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier, rawString } from '../common/idempotency-fingerprint';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { CAREGIVER_SUPPORT_CODE, CAREGIVER_SUPPORT_CODE_SYSTEM, CAREGIVER_SUPPORT_IDEMPOTENCY_SYSTEM, CAREGIVER_SUPPORT_PROFILE, CAREGIVER_SUPPORT_TYPES, CaregiverSupportType, SubmitCaregiverSupportBody } from './caregiver-support.contract';

/** 照顧者支持服務的記錄骨架；不計價、不送政府、不推導給付資格。 */
@Controller('caregiver-supports')
@UseGuards(SmartAuthGuard)
export class CaregiverSupportController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitCaregiverSupportBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req);
    this.scope(ctx, 'Patient', 'r'); this.scope(ctx, 'RelatedPerson', 'r'); this.scope(ctx, 'Observation', 'r'); this.scope(ctx, 'Observation', 'c');
    const key = this.key(idem); const patientId = this.id(body?.patientId, 'patientId'); const relatedPersonId = this.id(body?.relatedPersonId, 'relatedPersonId');
    const supportType = this.type(body?.supportType); const recordedAt = this.date(body?.recordedAt); const note = this.note(body?.note);
    // 🔴 完整內容指紋：同鍵換 relatedPerson/supportType/recordedAt/note 任一欄＝不同內容。
    const fingerprint = contentFingerprint({ patientId, relatedPersonId, supportType, recordedAt: rawString(body?.recordedAt), note });
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant);
    if (patient.resourceType !== 'Patient' || patient.id !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    if (hasPatientScope(ctx.scopes)) { if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient'); this.tenantAuthz.enforcePatientScope(patient, ctx.patient); }
    const related = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'RelatedPerson', relatedPersonId), ctx.tenant);
    if (related.resourceType !== 'RelatedPerson' || related.id !== relatedPersonId || (related as any).patient?.reference !== `Patient/${patientId}`) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'related person is not bound to patient');
    const resource = { resourceType: 'Observation', meta: { profile: [CAREGIVER_SUPPORT_PROFILE] }, identifier: [{ system: CAREGIVER_SUPPORT_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint)], status: 'final', code: { coding: [{ system: CAREGIVER_SUPPORT_CODE_SYSTEM, code: CAREGIVER_SUPPORT_CODE }], text: '家庭照顧者支持服務' }, subject: { reference: `Patient/${patientId}` }, performer: [{ reference: `RelatedPerson/${relatedPersonId}` }], effectiveDateTime: recordedAt, valueCodeableConcept: { coding: [{ system: CAREGIVER_SUPPORT_CODE_SYSTEM, code: supportType }] }, ...(note ? { note: [{ text: note }] } : {}) } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, `identifier=${CAREGIVER_SUPPORT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`);
    const landedId = typeof found.resource.id === 'string' ? found.resource.id : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'support readback missing id');
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Observation', landedId), ctx.tenant);
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!found.created) assertIdempotentContentMatch(readback, fingerprint, 'LTCS-CAREGIVER-409-IDEMPOTENCY-CONFLICT', 'LTCS-CAREGIVER-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(readback, patientId, relatedPersonId, key, supportType);
    res.status(found.created ? 201 : 200); return { created: found.created, resource: readback };
  }

  /** 🔴 完整 readback envelope：型別/狀態/專屬碼/冪等 identifier/supportType/病人/照顧者全驗（非只驗病人＋RelatedPerson）。 */
  private assertReadback(resource: FhirResource, patientId: string, relatedPersonId: string, key: string, supportType: CaregiverSupportType): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      performer?: Array<{ reference?: unknown }>;
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      valueCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const idOk = row.identifier?.some((i) => i.system === CAREGIVER_SUPPORT_IDEMPOTENCY_SYSTEM && i.value === key);
    const codeOk = row.code?.coding?.some((c) => c.system === CAREGIVER_SUPPORT_CODE_SYSTEM && c.code === CAREGIVER_SUPPORT_CODE);
    const typeOk = row.valueCodeableConcept?.coding?.some((c) => c.system === CAREGIVER_SUPPORT_CODE_SYSTEM && c.code === supportType);
    const performerOk = row.performer?.some((p) => p.reference === `RelatedPerson/${relatedPersonId}`);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !performerOk
      || !idOk
      || !codeOk
      || !typeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'support readback mismatch');
    }
  }

  @Get('active')
  async list(@Req() req: Request, @Query('patientId') patientRaw: unknown, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.scope(ctx, 'Patient', 'r'); this.scope(ctx, 'Observation', 'r'); const patientId = this.id(patientRaw, 'patientId');
    if (hasPatientScope(ctx.scopes) && ctx.patient !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list launch patient');
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant); if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(patient, ctx.patient!);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant); const bundle = this.tenantAuthz.enforce(await this.fhir.search(ctx.tenant, 'Observation', { subject: `Patient/${patientId}`, status: 'final', [sec.key]: sec.value, _sort: '-_lastUpdated' }), ctx.tenant);
    // 逐筆再比對 subject（防禦縱深）：search 的 subject 參數只是「下游承諾」，
    // 若下游 compartment 外洩或忽略 subject，仍不得把同租戶別病人的照顧者紀錄混入本病人清單。
    // 逐筆再比對 subject（防禦縱深）：search 的 subject 參數只是「下游承諾」，
    // 若下游 compartment 外洩或忽略 subject，仍不得把同租戶別病人的照顧者紀錄混入本病人清單。
    const entries = (Array.isArray((bundle as any).entry) ? (bundle as any).entry : []).map((e: any) => e.resource).filter((r: any) => r?.resourceType === 'Observation' && r.subject?.reference === `Patient/${patientId}` && r.code?.coding?.some((c: any) => c.system === CAREGIVER_SUPPORT_CODE_SYSTEM && c.code === CAREGIVER_SUPPORT_CODE));
    res.status(200); return { patientId, total: entries.length, entries };
  }
  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private key(v: string | undefined) { const x = v?.trim() ?? ''; if (!x || !/^[A-Za-z0-9._:-]{1,200}$/.test(x)) throw new BadRequestException('invalid Idempotency-Key'); return x; }
  private id(v: unknown, label: string) { const x = typeof v === 'string' ? v.trim() : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(x) || x === '.' || x === '..') throw new BadRequestException(`invalid ${label}`); return x; }
  private type(v: unknown): CaregiverSupportType { if (typeof v !== 'string' || !CAREGIVER_SUPPORT_TYPES.includes(v as CaregiverSupportType)) throw new BadRequestException('invalid supportType'); return v as CaregiverSupportType; }
  private date(v: unknown) { if (v === undefined || v === null || v === '') return new Date().toISOString(); if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new BadRequestException('invalid recordedAt'); return v; }
  private note(v: unknown) { if (v == null) return null; if (typeof v !== 'string' || v.trim().length > 1000) throw new BadRequestException('invalid note'); return v.trim() || null; }
}
