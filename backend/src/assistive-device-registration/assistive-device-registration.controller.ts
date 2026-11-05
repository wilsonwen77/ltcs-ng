import { BadRequestException, Body, ConflictException, Controller, Get, Headers, Inject, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { DEVICE_TYPES, DeviceType } from '../device/device.contract';
import { ASSISTIVE_DEVICE_REGISTRATION_CODE, ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM, ASSISTIVE_DEVICE_REGISTRATION_EXT, ASSISTIVE_DEVICE_REGISTRATION_FINGERPRINT_SYSTEM, ASSISTIVE_DEVICE_REGISTRATION_IDEMPOTENCY_SYSTEM, ASSISTIVE_DEVICE_REGISTRATION_PROFILE, ASSISTIVE_DEVICE_REGISTRATION_STATUSES, AssistiveDeviceRegistrationStatus, SubmitAssistiveDeviceRegistrationBody } from './assistive-device-registration.contract';

@Controller('assistive-device-registrations')
@UseGuards(SmartAuthGuard)
export class AssistiveDeviceRegistrationController {
  constructor(@Inject(FHIR_CLIENT) private readonly fhir: IFhirClient, private readonly tenantAuthz: TenantAuthzService, private readonly writePipeline: WritePipelineService) {}

  @Post()
  async create(@Req() req: Request, @Headers('idempotency-key') idemHeader: string | undefined, @Body() body: SubmitAssistiveDeviceRegistrationBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r'); this.requireScope(ctx, 'Basic', 'r'); this.requireScope(ctx, 'Basic', 'c');
    const key = this.idempotencyKey(idemHeader); const patientId = this.patientId(body?.patientId); const deviceType = this.deviceType(body?.deviceType); const status = this.status(body?.applicationStatus); const assetId = this.assetId(body?.assetId);
    const fingerprint = createHash('sha256').update(JSON.stringify([patientId, deviceType, status, assetId])).digest('hex');
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant);
    if (patient.resourceType !== 'Patient' || patient.id !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    if (hasPatientScope(ctx.scopes)) { if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient'); this.tenantAuthz.enforcePatientScope(patient, ctx.patient); }
    const resource = { resourceType: 'Basic', meta: { profile: [ASSISTIVE_DEVICE_REGISTRATION_PROFILE] }, identifier: [{ system: ASSISTIVE_DEVICE_REGISTRATION_IDEMPOTENCY_SYSTEM, value: key }, { system: ASSISTIVE_DEVICE_REGISTRATION_FINGERPRINT_SYSTEM, value: fingerprint }], code: { coding: [{ system: ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM, code: ASSISTIVE_DEVICE_REGISTRATION_CODE }] }, subject: { reference: `Patient/${patientId}` }, extension: [{ url: ASSISTIVE_DEVICE_REGISTRATION_EXT.deviceType, valueCode: deviceType }, { url: ASSISTIVE_DEVICE_REGISTRATION_EXT.applicationStatus, valueCode: status }, ...(assetId ? [{ url: ASSISTIVE_DEVICE_REGISTRATION_EXT.assetId, valueString: assetId }] : [])] } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource); const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant); const ifNoneExist = `identifier=${ASSISTIVE_DEVICE_REGISTRATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(key)}&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Basic', prepared, ifNoneExist); const id = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'assistive registration missing id');
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Basic', id), ctx.tenant); this.assertIdentity(readback, key, patientId, deviceType, status);
    const storedFp = this.fingerprint(readback); if (storedFp !== fingerprint && !created) throw new ConflictException({ code: 'LTCS-ASSISTIVE-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' }); if (storedFp !== fingerprint) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'assistive registration integrity mismatch');
    res.status(created ? 201 : 200); return { created, resource: readback };
  }
  /** 列某病人已登錄輔具（唯讀；嚴格只回本病人、本租戶、輔具登錄碼）。比照 vital-signs listActive。 */
  @Get('active')
  async listActive(@Req() req: Request, @Query('patientId') patientIdRaw: unknown, @Res({ passthrough: true }) res: Response): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Basic', 'r');
    const patientId = this.patientId(patientIdRaw);
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (patientId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }
    const patient = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Patient', patientId), ctx.tenant);
    if (patient.resourceType !== 'Patient' || patient.id !== patientId) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    if (hasPatientScope(ctx.scopes)) this.tenantAuthz.enforcePatientScope(patient, ctx.patient!);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Basic', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.isRegistration(r)) continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isRegistration(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM && c.code === ASSISTIVE_DEVICE_REGISTRATION_CODE);
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  private ctx(req: Request): SmartContext { return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY]; }
  private requireScope(ctx: SmartContext, type: string, op: 'r' | 'c'): void { if (!scopesAllow(ctx.scopes, type, op)) throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${type}.${op}`); }
  private idempotencyKey(v: string | undefined): string { const k = typeof v === 'string' ? v.trim() : ''; if (!k || !/^[A-Za-z0-9._:-]{1,200}$/.test(k)) throw new BadRequestException('Idempotency-Key 無效'); return k; }
  private patientId(v: unknown): string { const id = typeof v === 'string' ? v.trim() : ''; if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId'); return id; }
  private deviceType(v: unknown): DeviceType { if (typeof v !== 'string' || !DEVICE_TYPES.includes(v as DeviceType)) throw new BadRequestException('invalid deviceType'); return v as DeviceType; }
  private status(v: unknown): AssistiveDeviceRegistrationStatus { if (typeof v !== 'string' || !ASSISTIVE_DEVICE_REGISTRATION_STATUSES.includes(v as AssistiveDeviceRegistrationStatus)) throw new BadRequestException('invalid applicationStatus'); return v as AssistiveDeviceRegistrationStatus; }
  private assetId(v: unknown): string | null { if (v === undefined || v === null || v === '') return null; if (typeof v !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(v.trim())) throw new BadRequestException('invalid assetId'); return v.trim(); }
  private fingerprint(r: FhirResource): string { const hit = (r as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier?.find(x => x.system === ASSISTIVE_DEVICE_REGISTRATION_FINGERPRINT_SYSTEM); return typeof hit?.value === 'string' ? hit.value : ''; }
  private assertIdentity(r: FhirResource, key: string, patientId: string, deviceType: DeviceType, status: AssistiveDeviceRegistrationStatus): void { const row = r as { resourceType?: unknown; identifier?: Array<{ system?: unknown; value?: unknown }>; subject?: { reference?: unknown }; extension?: Array<Record<string, unknown>> }; const ext = row.extension ?? []; const has = (url: string, value: string) => ext.some(x => x.url === url && (x.valueCode === value || x.valueString === value)); if (row.resourceType !== 'Basic' || !row.identifier?.some(x => x.system === ASSISTIVE_DEVICE_REGISTRATION_IDEMPOTENCY_SYSTEM && x.value === key) || row.subject?.reference !== `Patient/${patientId}` || !has(ASSISTIVE_DEVICE_REGISTRATION_EXT.deviceType, deviceType) || !has(ASSISTIVE_DEVICE_REGISTRATION_EXT.applicationStatus, status)) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'assistive registration readback mismatch'); }
}
