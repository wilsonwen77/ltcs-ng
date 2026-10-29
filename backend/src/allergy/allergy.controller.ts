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
  ALLERGY_CATEGORIES,
  ALLERGY_CRITICALITIES,
  ALLERGY_IDEMPOTENCY_SYSTEM,
  ALLERGY_PROFILE,
  AllergyCategory,
  AllergyCriticality,
  CLINICAL_STATUS_SYSTEM,
  SubmitAllergyBody,
} from './allergy.contract';

/**
 * 過敏 API（AllergyIntolerance/LtcsAllergyIntolerance）。記住民過敏，供給藥/伙食把關。
 * 病人隔離（patient-compartment）＋租戶＋分類白名單硬擋＋Idempotency-Key＋readback，比照 service-record。
 */
@Controller('allergies')
@UseGuards(SmartAuthGuard)
export class AllergyController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createAllergy(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitAllergyBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'AllergyIntolerance', 'r');
    this.requireScope(ctx, 'AllergyIntolerance', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const substance = this.substance(body?.substance);
    const category = this.category(body?.category);
    const criticality = this.criticality(body?.criticality);
    const reaction = this.optionalText(body?.reaction, 'reaction', 1000);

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
      resourceType: 'AllergyIntolerance',
      meta: { profile: [ALLERGY_PROFILE] },
      identifier: [{ system: ALLERGY_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      clinicalStatus: { coding: [{ system: CLINICAL_STATUS_SYSTEM, code: 'active' }] },
      category: [category],
      criticality,
      code: { text: substance },
      patient: { reference: `Patient/${patientId}` },
      recordedDate: new Date().toISOString(),
      ...(reaction ? { reaction: [{ manifestation: [{ text: reaction }] }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${ALLERGY_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'AllergyIntolerance', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'allergy 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'AllergyIntolerance', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, category, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 單位過敏看板：列全租戶過敏（跨住民）。唯讀。
   * 🔴 只允許 user/system 層；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'AllergyIntolerance', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'AllergyIntolerance', { [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'AllergyIntolerance') continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案過敏（唯讀；嚴格只回本病人）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'AllergyIntolerance', 'r');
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
    const bundle = await this.fhir.search(ctx.tenant, 'AllergyIntolerance', {
      patient: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'AllergyIntolerance') continue;
      if ((r as { patient?: { reference?: unknown } }).patient?.reference !== `Patient/${patientId}`) continue;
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
    if (key === '') throw new BadRequestException('allergy requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private substance(value: unknown): string {
    const s = typeof value === 'string' ? value.trim() : '';
    if (s === '') throw new BadRequestException('allergy 需填過敏原（substance）');
    if (s.length > 200) throw new BadRequestException('substance too long');
    return s;
  }

  private category(value: unknown): AllergyCategory {
    if (typeof value !== 'string' || !ALLERGY_CATEGORIES.includes(value as AllergyCategory)) {
      throw new BadRequestException('invalid category (過敏分類白名單外)');
    }
    return value as AllergyCategory;
  }

  private criticality(value: unknown): AllergyCriticality {
    if (value === undefined || value === null || value === '') return 'low';
    if (typeof value !== 'string' || !ALLERGY_CRITICALITIES.includes(value as AllergyCriticality)) {
      throw new BadRequestException('invalid criticality (low | high)');
    }
    return value as AllergyCriticality;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private assertReadback(resource: FhirResource, patientId: string, category: AllergyCategory, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      patient?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      category?: unknown;
    };
    const identifierOk = row.identifier?.some((i) => i.system === ALLERGY_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const categoryOk = Array.isArray(row.category) && row.category.includes(category);
    if (
      row.resourceType !== 'AllergyIntolerance'
      || row.patient?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !categoryOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'allergy readback mismatch');
    }
  }
}
