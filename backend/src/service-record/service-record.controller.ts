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
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  SERVICE_ACTIVITIES,
  SERVICE_ACTIVITY_SYSTEM,
  SERVICE_RECORD_IDEMPOTENCY_SYSTEM,
  SERVICE_RECORD_PROFILE,
  ServiceActivity,
  SubmitServiceRecordBody,
} from './service-record.contract';

/**
 * 服務紀錄 API（Procedure/LtcsServiceRecord）。記機構對住民的照護活動留痕。
 * 病人隔離（patient-compartment）＋租戶＋活動白名單硬擋＋Idempotency-Key＋readback，比照 medication-statement。
 */
@Controller('service-records')
@UseGuards(SmartAuthGuard)
export class ServiceRecordController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createRecord(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitServiceRecordBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Procedure', 'r');
    this.requireScope(ctx, 'Procedure', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const activity = this.activity(body?.activity);
    const performedDateTime = this.performedDateTime(body?.performedDateTime);
    const performerId = this.optionalId(body?.performerId, 'performerId');
    const note = this.optionalNote(body?.note);

    // 建立前讀回病人：enforce 租戶＋（patient-scope）compartment，與 medication-statement 同一把關。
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
      resourceType: 'Procedure',
      meta: { profile: [SERVICE_RECORD_PROFILE] },
      identifier: [{ system: SERVICE_RECORD_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'completed',
      subject: { reference: `Patient/${patientId}` },
      code: { coding: [{ system: SERVICE_ACTIVITY_SYSTEM, code: activity }] },
      performedDateTime,
      ...(performerId ? { performer: [{ actor: { reference: `Practitioner/${performerId}` } }] } : {}),
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${SERVICE_RECORD_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'Procedure',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'service record 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Procedure', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    this.assertReadback(authorized, patientId, activity, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案服務紀錄（唯讀；嚴格只回本病人、status completed）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Query('activity') activityRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Procedure', 'r');
    const patientId = this.patientId(patientIdRaw);
    const activity = activityRaw === undefined || activityRaw === '' ? undefined : this.activity(activityRaw);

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
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient!);
    }

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Procedure', {
      subject: `Patient/${patientId}`,
      status: 'completed',
      ...(activity ? { code: `${SERVICE_ACTIVITY_SYSTEM}|${activity}` } : {}),
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    }
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as (FhirResource & {
        status?: unknown;
        subject?: { reference?: unknown };
        code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      }) | undefined;
      if (!r || r.resourceType !== 'Procedure') continue;
      if (r.status !== 'completed') continue;
      if (r.subject?.reference !== `Patient/${patientId}`) continue;
      if (activity && !r.code?.coding?.some((c: { system?: unknown; code?: unknown }) => c.system === SERVICE_ACTIVITY_SYSTEM && c.code === activity)) continue;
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
    if (key === '') throw new BadRequestException('service record requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private activity(value: unknown): ServiceActivity {
    if (typeof value !== 'string' || !SERVICE_ACTIVITIES.includes(value as ServiceActivity)) {
      throw new BadRequestException('invalid activity (照護活動白名單外)');
    }
    return value as ServiceActivity;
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

  private optionalNote(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException('invalid note');
    const text = value.trim();
    if (text === '') return null;
    if (text.length > 1000) throw new BadRequestException('note too long');
    return text;
  }

  private assertReadback(resource: FhirResource, patientId: string, activity: ServiceActivity, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some((i) => i.system === SERVICE_RECORD_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const codeOk = row.code?.coding?.some((c) => c.system === SERVICE_ACTIVITY_SYSTEM && c.code === activity);
    if (
      row.resourceType !== 'Procedure'
      || row.status !== 'completed'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'service record readback mismatch');
    }
  }
}
