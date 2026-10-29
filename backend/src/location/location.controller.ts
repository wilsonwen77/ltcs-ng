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
  ALL_EVENTS,
  FLAG_SEVERITY_EXT,
  LOCATION_EVENT_SYSTEM,
  LOCATION_FLAG_PROFILE,
  LOCATION_IDEMPOTENCY_SYSTEM,
  LocationEvent,
  RESIDENT_EVENTS,
  SEVERITIES,
  STAFF_EVENTS,
  SUBJECT_TYPES,
  Severity,
  SubjectType,
  SubmitLocationEventBody,
} from './location.contract';

const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';

/**
 * 室內定位事件入站 API（Flag/LtcsLocationEventFlag）。接外部定位平台安全/調度事件→告警。
 * 住民事件綁 Patient、人員調度事件綁 Practitioner；白名單硬擋、對象須本租戶既有、租戶隔離、readback。
 * 🔴 僅收「事件＋樓層/區域脈絡」，不收原始座標流。
 */
@Controller('location-events')
@UseGuards(SmartAuthGuard)
export class LocationController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async ingest(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitLocationEventBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Flag', 'r');
    this.requireScope(ctx, 'Flag', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const subjectType = this.subjectType(body?.subjectType);
    const subjectId = this.fhirId(body?.subjectId, 'subjectId');
    const event = this.event(body?.event, subjectType);
    const severity = this.severity(body?.severity, event);
    const floor = this.optionalText(body?.floor, 'floor', 100);
    const zone = this.optionalText(body?.zone, 'zone', 100);
    const effectiveDateTime = this.effectiveDateTime(body?.effectiveDateTime);
    const note = this.optionalText(body?.note, 'note', 1000);

    const resourceType = subjectType === 'patient' ? 'Patient' : 'Practitioner';
    this.requireScope(ctx, resourceType, 'r');

    // 對象須本租戶既有（防 dangling／跨租戶）。
    const subject = await this.fhir.read(ctx.tenant, resourceType, subjectId);
    const authorizedSubject = this.tenantAuthz.enforce(subject, ctx.tenant);
    if (authorizedSubject.resourceType !== resourceType || authorizedSubject.id !== subjectId) {
      throw new BadRequestException({ code: 'LTCS-LOC-400-SUBJECT-NOT-FOUND', message: '找不到對象（subject）' });
    }
    // 住民事件＋patient-scope：綁 launch patient。
    if (subjectType === 'patient' && hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedSubject, ctx.patient);
    }

    const dataExt: Record<string, string> = {};
    if (floor) dataExt.floor = floor;
    if (zone) dataExt.zone = zone;
    const extension: Array<{ url: string; valueString: string }> = [{ url: FLAG_SEVERITY_EXT, valueString: severity }];
    if (Object.keys(dataExt).length) extension.push({ url: FLAG_DATA_EXT, valueString: JSON.stringify(dataExt) });

    const resource = {
      resourceType: 'Flag',
      meta: { profile: [LOCATION_FLAG_PROFILE] },
      identifier: [{ system: LOCATION_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'active',
      code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: event }] },
      subject: { reference: `${resourceType}/${subjectId}` },
      period: { start: effectiveDateTime },
      extension,
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${LOCATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Flag', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'location event 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Flag', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (subjectType === 'patient' && hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    this.assertReadback(authorized, resourceType, subjectId, event, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 機構層定位告警看板（唯讀；全租戶 active 定位 Flag，住民＋人員調度皆列）。僅機構員工可用，patient-scope 一律擋。 */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Flag', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit location board is not available to patient-scope');
    }
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Flag', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Flag') continue;
      if ((r as { status?: unknown }).status !== 'active') continue;
      if (!this.isLocationEvent(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列某對象的定位事件告警（唯讀；status active、專屬定位碼）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('subjectType') subjectTypeRaw: unknown,
    @Query('subjectId') subjectIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Flag', 'r');
    const subjectType = this.subjectType(subjectTypeRaw);
    const subjectId = this.fhirId(subjectIdRaw, 'subjectId');
    const resourceType = subjectType === 'patient' ? 'Patient' : 'Practitioner';

    if (subjectType === 'patient' && hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (subjectId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Flag', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (subjectType === 'patient' && hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    }
    const ref = `${resourceType}/${subjectId}`;
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Flag') continue;
      if ((r as { status?: unknown }).status !== 'active') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== ref) continue;
      if (!this.isLocationEvent(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  private isLocationEvent(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === LOCATION_EVENT_SYSTEM);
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
    if (key === '') throw new BadRequestException('location event requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private subjectType(value: unknown): SubjectType {
    if (typeof value !== 'string' || !SUBJECT_TYPES.includes(value as SubjectType)) {
      throw new BadRequestException('invalid subjectType (patient | practitioner)');
    }
    return value as SubjectType;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private event(value: unknown, subjectType: SubjectType): LocationEvent {
    if (typeof value !== 'string' || !ALL_EVENTS.includes(value as LocationEvent)) {
      throw new BadRequestException('invalid event (定位事件白名單外)');
    }
    const ev = value as LocationEvent;
    const isResidentEv = (RESIDENT_EVENTS as readonly string[]).includes(ev);
    const isStaffEv = (STAFF_EVENTS as readonly string[]).includes(ev);
    if (subjectType === 'patient' && !isResidentEv) {
      throw new BadRequestException({ code: 'LTCS-LOC-400-EVENT-SUBJECT-MISMATCH', message: '住民對象須配住民事件' });
    }
    if (subjectType === 'practitioner' && !isStaffEv) {
      throw new BadRequestException({ code: 'LTCS-LOC-400-EVENT-SUBJECT-MISMATCH', message: '人員對象須配人員調度事件' });
    }
    return ev;
  }

  private severity(value: unknown, event: LocationEvent): Severity {
    if (value === undefined || value === null || value === '') {
      if (event === 'sos' || event === 'fall-suspected') return 'critical';
      if (event === 'dispatch-available' || event === 'dispatch-assigned' || event === 'off-site') return 'info';
      return 'warning';
    }
    if (typeof value !== 'string' || !SEVERITIES.includes(value as Severity)) {
      throw new BadRequestException('invalid severity (info | warning | critical)');
    }
    return value as Severity;
  }

  private effectiveDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid effectiveDateTime');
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

  private assertReadback(resource: FhirResource, resourceType: string, subjectId: string, event: LocationEvent, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some((i) => i.system === LOCATION_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const codeOk = row.code?.coding?.some((c) => c.system === LOCATION_EVENT_SYSTEM && c.code === event);
    if (
      row.resourceType !== 'Flag'
      || row.status !== 'active'
      || row.subject?.reference !== `${resourceType}/${subjectId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'location event readback mismatch');
    }
  }
}
