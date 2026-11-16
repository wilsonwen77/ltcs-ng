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
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  DEVICE_TYPE_SYSTEM,
  DEVICE_TYPES,
  DEVICE_USE_IDEMPOTENCY_SYSTEM,
  DEVICE_USE_PROFILE,
  DeviceType,
  SubmitDeviceBody,
} from './device.contract';

/**
 * 輔具使用 API（DeviceUseStatement/LtcsDeviceUse）。記住民使用中的輔具。
 * 病人隔離（patient-compartment）＋租戶＋類別白名單硬擋＋Idempotency-Key＋readback。
 */
@Controller('device-uses')
@UseGuards(SmartAuthGuard)
export class DeviceController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createDevice(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitDeviceBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'DeviceUseStatement', 'r');
    this.requireScope(ctx, 'DeviceUseStatement', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const deviceType = this.deviceType(body?.deviceType);
    const recordedOn = this.recordedOn(body?.recordedOn);
    const note = this.optionalText(body?.note, 'note', 1000);
    // 🔴 完整內容指紋：同鍵換 deviceType/recordedOn/note 任一欄＝不同內容。
    const fingerprint = contentFingerprint({ patientId, deviceType, recordedOn: rawString(body?.recordedOn), note });

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    const resource = {
      resourceType: 'DeviceUseStatement',
      meta: { profile: [DEVICE_USE_PROFILE] },
      identifier: [{ system: DEVICE_USE_IDEMPOTENCY_SYSTEM, value: idempotencyKey }, fingerprintIdentifier(fingerprint)],
      status: 'active',
      subject: { reference: `Patient/${patientId}` },
      recordedOn,
      device: { concept: { coding: [{ system: DEVICE_TYPE_SYSTEM, code: deviceType }] } },
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${DEVICE_USE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'DeviceUseStatement', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'device use 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'DeviceUseStatement', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!created) assertIdempotentContentMatch(authorized, fingerprint, 'LTCS-DEVICE-409-IDEMPOTENCY-CONFLICT', 'LTCS-DEVICE-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(authorized, patientId, deviceType, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案輔具（唯讀；嚴格只回本病人、status active）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'DeviceUseStatement', 'r');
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
    const bundle = await this.fhir.search(ctx.tenant, 'DeviceUseStatement', {
      subject: `Patient/${patientId}`,
      status: 'active',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'DeviceUseStatement') continue;
      if ((r as { status?: unknown }).status !== 'active') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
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
    if (key === '') throw new BadRequestException('device use requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private deviceType(value: unknown): DeviceType {
    if (typeof value !== 'string' || !DEVICE_TYPES.includes(value as DeviceType)) {
      throw new BadRequestException('invalid deviceType (輔具類別白名單外)');
    }
    return value as DeviceType;
  }

  private recordedOn(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid recordedOn');
    return value;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private assertReadback(resource: FhirResource, patientId: string, deviceType: DeviceType, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      device?: { concept?: { coding?: Array<{ system?: unknown; code?: unknown }> } };
    };
    const identifierOk = row.identifier?.some((i) => i.system === DEVICE_USE_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const deviceOk = row.device?.concept?.coding?.some((c) => c.system === DEVICE_TYPE_SYSTEM && c.code === deviceType);
    if (
      row.resourceType !== 'DeviceUseStatement'
      || row.status !== 'active'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !deviceOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'device use readback mismatch');
    }
  }
}
