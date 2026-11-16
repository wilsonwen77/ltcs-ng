import { BadRequestException, Body, Controller, Get, Headers, Inject, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier, rawString } from '../common/idempotency-fingerprint';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { ACTIVITY_CODE, ACTIVITY_CODE_SYSTEM, ACTIVITY_IDEMPOTENCY_SYSTEM, ACTIVITY_PHASE_MARKER, ACTIVITY_PHASE_SYSTEM, ACTIVITY_PHASES, ACTIVITY_PROFILE, ACTIVITY_TYPES, ActivityPhase, ActivityType, SubmitActivityBody } from './activity.contract';

/** 長照活動記錄骨架；純照護活動、不計價、不送政府、不推導給付資格。 */
@Controller('activities')
@UseGuards(SmartAuthGuard)
export class ActivityController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') idem: string | undefined, @Body() body: SubmitActivityBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req);
    this.scope(ctx, 'Patient', 'r'); this.scope(ctx, 'Observation', 'r'); this.scope(ctx, 'Observation', 'c');
    const key = this.key(idem); const patientId = this.id(body?.patientId, 'patientId');
    const activityType = this.type(body?.activityType); const phase = this.phase(body?.phase); const recordedAt = this.date(body?.recordedAt); const note = this.note(body?.note);
    // 🔴 完整內容指紋：同鍵換 activityType/phase/recordedAt/note 任一欄＝不同內容。
    const fingerprint = contentFingerprint({ patientId, activityType, phase, recordedAt: rawString(body?.recordedAt), note });
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant);
    if (patient.resourceType !== 'Patient' || patient.id !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    if (hasPatientScope(ctx.scopes)) { if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient'); this.tenantAuthz.enforcePatientScope(patient, ctx.patient); }
    const resource = { resourceType: 'Observation', meta: { profile: [ACTIVITY_PROFILE] }, identifier: [{ system: ACTIVITY_IDEMPOTENCY_SYSTEM, value: key }, fingerprintIdentifier(fingerprint)], status: 'final', code: { coding: [{ system: ACTIVITY_CODE_SYSTEM, code: ACTIVITY_CODE }], text: '長照活動記錄' }, subject: { reference: `Patient/${patientId}` }, effectiveDateTime: recordedAt, valueCodeableConcept: { coding: [{ system: ACTIVITY_CODE_SYSTEM, code: activityType }] }, component: [{ code: { coding: [{ system: ACTIVITY_PHASE_SYSTEM, code: ACTIVITY_PHASE_MARKER }] }, valueCodeableConcept: { coding: [{ system: ACTIVITY_PHASE_SYSTEM, code: phase }] } }], ...(note ? { note: [{ text: note }] } : {}) } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const found = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, `identifier=${ACTIVITY_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`);
    const landedId = typeof found.resource.id === 'string' ? found.resource.id : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId)) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'activity readback missing id');
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Observation', landedId), ctx.tenant);
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!found.created) assertIdempotentContentMatch(readback, fingerprint, 'LTCS-ACTIVITY-409-IDEMPOTENCY-CONFLICT', 'LTCS-ACTIVITY-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(readback, patientId, key, activityType, phase);
    res.status(found.created ? 201 : 200); return { created: found.created, resource: readback };
  }

  /** 🔴 完整 readback envelope：型別/狀態/專屬碼/冪等 identifier/activityType/phase/病人全驗。 */
  private assertReadback(resource: FhirResource, patientId: string, key: string, activityType: ActivityType, phase: ActivityPhase): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      valueCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; valueCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
    };
    const idOk = row.identifier?.some((i) => i.system === ACTIVITY_IDEMPOTENCY_SYSTEM && i.value === key);
    const codeOk = row.code?.coding?.some((c) => c.system === ACTIVITY_CODE_SYSTEM && c.code === ACTIVITY_CODE);
    const typeOk = row.valueCodeableConcept?.coding?.some((c) => c.system === ACTIVITY_CODE_SYSTEM && c.code === activityType);
    const phaseOk = row.component?.some((cp) => cp.code?.coding?.some((c) => c.system === ACTIVITY_PHASE_SYSTEM && c.code === ACTIVITY_PHASE_MARKER) && cp.valueCodeableConcept?.coding?.some((c) => c.system === ACTIVITY_PHASE_SYSTEM && c.code === phase));
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !idOk
      || !codeOk
      || !typeOk
      || !phaseOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'activity readback mismatch');
    }
  }

  @Get('active')
  async list(@Req() req: Request, @Query('patientId') patientRaw: unknown, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req); this.scope(ctx, 'Patient', 'r'); this.scope(ctx, 'Observation', 'r'); const patientId = this.id(patientRaw, 'patientId');
    if (hasPatientScope(ctx.scopes) && ctx.patient !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list launch patient');
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant); if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(patient, ctx.patient!);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const raw = await this.fhir.search(ctx.tenant, 'Observation', { subject: `Patient/${patientId}`, status: 'final', [sec.key]: sec.value, _sort: '-_lastUpdated' });
    // 🔴 M3 依賴失敗不得偽裝成功：先結構閘後授權閘。下游回非物件/非 Bundle/非 searchset(history/collection/
    //    transaction-response 可能夾舊版本/已刪筆/非查詢結果)/entry 非陣列 → 明確 503，不得當「沒有活動(total 0)」靜默回 200。
    if (!raw || typeof raw !== 'object' || (raw as { resourceType?: unknown }).resourceType !== 'Bundle') throw new FhirUnavailableException('activity list expected searchset Bundle');
    const bundle = this.tenantAuthz.enforce(raw as FhirResource, ctx.tenant) as FhirResource & { type?: unknown; entry?: unknown };
    if (bundle.type !== 'searchset') throw new FhirUnavailableException(`activity list expected searchset Bundle (got type=${String(bundle.type)})`);
    if (bundle.entry !== undefined && !Array.isArray(bundle.entry)) throw new FhirUnavailableException('activity list Bundle.entry malformed');
    const rawEntries: any[] = Array.isArray(bundle.entry) ? bundle.entry : [];
    // 逐筆防禦縱深：search 的 subject 參數只是「下游承諾」，若下游 compartment 外洩或忽略 subject，
    // 仍不得把同租戶別病人的活動紀錄混入本病人清單；patient-scope 另逐筆 enforcePatientScope（malformed/無法綁 patient 的 fail-closed）。
    const entries: any[] = [];
    for (const e of rawEntries) {
      const r = e?.resource;
      if (r?.resourceType !== 'Observation' || r.subject?.reference !== `Patient/${patientId}` || !r.code?.coding?.some((c: any) => c.system === ACTIVITY_CODE_SYSTEM && c.code === ACTIVITY_CODE)) continue;
      if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(r, ctx.patient!);
      entries.push(r);
    }
    res.status(200); return { patientId, total: entries.length, entries };
  }
  private ctx(req: Request): SmartContext { return (req as any)[SMART_CONTEXT_KEY]; }
  private scope(ctx: SmartContext, type: string, op: 'r' | 'c') { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private key(v: string | undefined) { const x = v?.trim() ?? ''; if (!x || !/^[A-Za-z0-9._:-]{1,200}$/.test(x)) throw new BadRequestException('invalid Idempotency-Key'); return x; }
  private id(v: unknown, label: string) { const x = typeof v === 'string' ? v.trim() : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(x) || x === '.' || x === '..') throw new BadRequestException(`invalid ${label}`); return x; }
  private type(v: unknown): ActivityType { if (typeof v !== 'string' || !ACTIVITY_TYPES.includes(v as ActivityType)) throw new BadRequestException('invalid activityType'); return v as ActivityType; }
  private phase(v: unknown): ActivityPhase { if (typeof v !== 'string' || !ACTIVITY_PHASES.includes(v as ActivityPhase)) throw new BadRequestException('invalid phase'); return v as ActivityPhase; }
  private date(v: unknown) { if (v === undefined || v === null || v === '') return new Date().toISOString(); if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new BadRequestException('invalid recordedAt'); return v; }
  private note(v: unknown) { if (v == null) return null; if (typeof v !== 'string' || v.trim().length > 1000) throw new BadRequestException('invalid note'); return v.trim() || null; }
}
