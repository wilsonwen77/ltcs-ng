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
  FALL_CODE,
  FALL_CODE_SYSTEM,
  FALL_IDEMPOTENCY_SYSTEM,
  FALL_LOCATION_SYSTEM,
  FALL_LOCATIONS,
  FALL_PROFILE,
  FallLocation,
  INJURY_LEVELS,
  InjuryLevel,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitFallBody,
} from './fall.contract';

/**
 * 跌倒紀錄 API（Observation/LtcsFallEvent）。記住民跌倒地點與傷害程度。
 * 病人隔離（patient-compartment）＋租戶＋地點/傷害白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback。
 */
@Controller('falls')
@UseGuards(SmartAuthGuard)
export class FallController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createFall(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitFallBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const location = this.location(body?.location);
    const injuryLevel = this.injuryLevel(body?.injuryLevel);
    const effectiveDateTime = this.effectiveDateTime(body?.effectiveDateTime);
    const note = this.optionalText(body?.note, 'note', 1000);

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
      resourceType: 'Observation',
      meta: { profile: [FALL_PROFILE] },
      identifier: [{ system: FALL_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'exam' }] }],
      code: { coding: [{ system: FALL_CODE_SYSTEM, code: FALL_CODE }], text: '跌倒事件' },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueString: injuryLevel,
      component: [{ code: { coding: [{ system: FALL_LOCATION_SYSTEM, code: location }] }, valueString: location }],
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${FALL_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'fall 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, injuryLevel, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 單位跌倒看板：列全租戶跌倒紀錄（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（跌倒率為評鑑核心指標）；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Observation', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Observation', { status: 'final', [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Observation' || !this.isFall(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案跌倒紀錄（唯讀；嚴格只回本病人、專屬跌倒碼）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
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
    const bundle = await this.fhir.search(ctx.tenant, 'Observation', {
      subject: `Patient/${patientId}`,
      status: 'final',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Observation') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      if (!this.isFall(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isFall(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === FALL_CODE_SYSTEM && c.code === FALL_CODE);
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
    if (key === '') throw new BadRequestException('fall requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private location(value: unknown): FallLocation {
    if (typeof value !== 'string' || !FALL_LOCATIONS.includes(value as FallLocation)) {
      throw new BadRequestException('invalid location (地點白名單外)');
    }
    return value as FallLocation;
  }

  private injuryLevel(value: unknown): InjuryLevel {
    if (typeof value !== 'string' || !INJURY_LEVELS.includes(value as InjuryLevel)) {
      throw new BadRequestException('invalid injuryLevel (傷害程度白名單外)');
    }
    return value as InjuryLevel;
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

  private assertReadback(resource: FhirResource, patientId: string, injuryLevel: InjuryLevel, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      valueString?: unknown;
    };
    const identifierOk = row.identifier?.some((i) => i.system === FALL_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || row.valueString !== injuryLevel
      || !this.isFall(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'fall readback mismatch');
    }
  }
}
