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
  DIET_TYPE_SYSTEM,
  DIET_TYPES,
  DietType,
  NUTRITION_ORDER_IDEMPOTENCY_SYSTEM,
  NUTRITION_ORDER_PROFILE,
  SubmitNutritionOrderBody,
} from './nutrition-order.contract';

/**
 * 飲食醫囑 API（NutritionOrder/LtcsNutritionOrder）。記住民餐型安排。
 * 病人隔離（patient-compartment）＋租戶＋餐型白名單硬擋＋Idempotency-Key＋readback，比照 service-record。
 */
@Controller('nutrition-orders')
@UseGuards(SmartAuthGuard)
export class NutritionOrderController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createOrder(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitNutritionOrderBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'NutritionOrder', 'r');
    this.requireScope(ctx, 'NutritionOrder', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const dietType = this.dietType(body?.dietType);
    const dateTime = this.dateTime(body?.dateTime);
    const performerId = this.optionalId(body?.performerId, 'performerId');
    const note = this.optionalNote(body?.note);
    // 🔴 完整內容指紋：同鍵換 dietType/dateTime/orderer/note 任一欄＝不同內容。
    const fingerprint = contentFingerprint({ patientId, dietType, dateTime: rawString(body?.dateTime), performerId, note });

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
      resourceType: 'NutritionOrder',
      meta: { profile: [NUTRITION_ORDER_PROFILE] },
      identifier: [{ system: NUTRITION_ORDER_IDEMPOTENCY_SYSTEM, value: idempotencyKey }, fingerprintIdentifier(fingerprint)],
      status: 'active',
      intent: 'order',
      patient: { reference: `Patient/${patientId}` },
      dateTime,
      oralDiet: { type: [{ coding: [{ system: DIET_TYPE_SYSTEM, code: dietType }] }] },
      ...(performerId ? { orderer: { reference: `Practitioner/${performerId}` } } : {}),
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${NUTRITION_ORDER_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'NutritionOrder', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'nutrition order 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'NutritionOrder', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 🔴 冪等命中既有筆：同鍵不同內容→409（不得靜默回原 200）；相同內容才回原筆。
    if (!created) assertIdempotentContentMatch(authorized, fingerprint, 'LTCS-NUTRITION-409-IDEMPOTENCY-CONFLICT', 'LTCS-NUTRITION-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(authorized, patientId, dietType, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案飲食醫囑（唯讀；嚴格只回本病人、status active）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'NutritionOrder', 'r');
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
    const bundle = await this.fhir.search(ctx.tenant, 'NutritionOrder', {
      patient: `Patient/${patientId}`,
      status: 'active',
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'NutritionOrder') continue;
      if ((r as { status?: unknown }).status !== 'active') continue;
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
    if (key === '') throw new BadRequestException('nutrition order requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private dietType(value: unknown): DietType {
    if (typeof value !== 'string' || !DIET_TYPES.includes(value as DietType)) {
      throw new BadRequestException('invalid dietType (餐型白名單外)');
    }
    return value as DietType;
  }

  private dateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid dateTime');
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

  private assertReadback(resource: FhirResource, patientId: string, dietType: DietType, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      patient?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      oralDiet?: { type?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }> };
    };
    const identifierOk = row.identifier?.some((i) => i.system === NUTRITION_ORDER_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const dietOk = row.oralDiet?.type?.some((tp) => tp.coding?.some((c) => c.system === DIET_TYPE_SYSTEM && c.code === dietType));
    if (
      row.resourceType !== 'NutritionOrder'
      || row.status !== 'active'
      || row.patient?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !dietOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'nutrition order readback mismatch');
    }
  }
}
