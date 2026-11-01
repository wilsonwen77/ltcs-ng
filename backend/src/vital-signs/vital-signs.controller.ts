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
  LOINC_SYSTEM,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitVitalSignBody,
  UCUM_SYSTEM,
  VITAL_SIGN_IDEMPOTENCY_SYSTEM,
  VITAL_SIGN_PROFILE,
  VITAL_SIGNS_CATEGORY,
  VITAL_TYPES,
  VitalType,
} from './vital-signs.contract';

/**
 * 生理量測 API（Observation/vital-signs）。記住民每日生理量測留痕。
 * 病人隔離（patient-compartment）＋租戶＋型別白名單＋值域硬擋＋Idempotency-Key＋readback，比照 service-record。
 */
@Controller('vital-signs')
@UseGuards(SmartAuthGuard)
export class VitalSignsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createVital(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitVitalSignBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const type = this.vitalType(body?.type);
    const def = VITAL_TYPES[type];
    const value = this.value(body?.value, def.min, def.max);
    const effectiveDateTime = this.effectiveDateTime(body?.effectiveDateTime);
    const performerId = this.optionalId(body?.performerId, 'performerId');
    const note = this.optionalNote(body?.note);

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
      meta: { profile: [VITAL_SIGN_PROFILE] },
      identifier: [{ system: VITAL_SIGN_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: VITAL_SIGNS_CATEGORY }] }],
      code: { coding: [{ system: LOINC_SYSTEM, code: def.loinc }] },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueQuantity: { value, unit: def.unit, system: UCUM_SYSTEM, code: def.unit },
      ...(performerId ? { performer: [{ reference: `Practitioner/${performerId}` }] } : {}),
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${VITAL_SIGN_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'Observation',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'vital sign 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) {
      this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    }
    this.assertReadback(authorized, patientId, def.loinc, value, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案生理量測（唯讀；嚴格只回本病人、vital-signs 類別、status final）。 */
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
      category: VITAL_SIGNS_CATEGORY,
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
      if ((r as { status?: unknown }).status !== 'final') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
      if (!this.isVitalSign(r)) continue; // 排除評估等其他 Observation
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isVitalSign(resource: FhirResource): boolean {
    const cats = (resource as { category?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }> }).category;
    const hasVitalCategory = Array.isArray(cats) && cats.some((c) =>
      c.coding?.some((x) => x.system === OBSERVATION_CATEGORY_SYSTEM && x.code === VITAL_SIGNS_CATEGORY));
    if (!hasVitalCategory) return false;

    // category 只表示「生理量測」大類，不能單獨辨識專屬 Observation。
    // glucose 也使用 vital-signs category，但以自有 CodeSystem/code 表示，避免重複出現在本清單。
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((x) =>
      x.system === LOINC_SYSTEM
      && Object.values(VITAL_TYPES).some((definition) => definition.loinc === x.code));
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
    if (key === '') throw new BadRequestException('vital sign requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private vitalType(value: unknown): VitalType {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(VITAL_TYPES, value)) {
      throw new BadRequestException('invalid type (生理量測型別白名單外)');
    }
    return value as VitalType;
  }

  private value(raw: unknown, min: number, max: number): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new BadRequestException('invalid value (須為數字)');
    if (raw < min || raw > max) {
      throw new BadRequestException({ code: 'LTCS-VITAL-400-OUT-OF-RANGE', message: `量測值超出合理值域（${min}–${max}）` });
    }
    return raw;
  }

  private effectiveDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid effectiveDateTime');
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

  private assertReadback(resource: FhirResource, patientId: string, loinc: string, value: number, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
      valueQuantity?: { value?: unknown };
    };
    const identifierOk = row.identifier?.some((i) => i.system === VITAL_SIGN_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const codeOk = row.code?.coding?.some((c) => c.system === LOINC_SYSTEM && c.code === loinc);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
      || row.valueQuantity?.value !== value
      || !this.isVitalSign(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'vital sign readback mismatch');
    }
  }
}
