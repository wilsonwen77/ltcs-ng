import {
  BadRequestException,
  Body,
  ConflictException,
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
  BED_ASSIGNMENT_CODE,
  BED_ASSIGNMENT_CODE_SYSTEM,
  BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM,
  BED_ASSIGNMENT_PROFILE,
  BED_CONTEXT_MAX,
  BED_LABEL_MAX,
  BED_STATUS_SYSTEM,
  BED_STATUSES,
  BedStatus,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitBedAssignmentBody,
} from './bed-assignment.contract';

/**
 * 床位指派紀錄 API（Observation/LtcsBedAssignment）。記住民床位指派/換床/撤床。
 * 病人隔離＋租戶＋狀態白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback。
 */
@Controller('bed-assignments')
@UseGuards(SmartAuthGuard)
export class BedAssignmentController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createBedAssignment(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitBedAssignmentBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const bedLabel = this.requiredText(body?.bedLabel, 'bedLabel', BED_LABEL_MAX);
    const status = this.status(body?.status);
    const floor = this.optionalText(body?.floor, 'floor', BED_CONTEXT_MAX);
    const room = this.optionalText(body?.room, 'room', BED_CONTEXT_MAX);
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

    const component: Array<Record<string, unknown>> = [
      { code: { coding: [{ system: BED_STATUS_SYSTEM, code: status }] }, valueString: status },
    ];
    if (floor) component.push({ code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'floor' }] }, valueString: floor });
    if (room) component.push({ code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: 'room' }] }, valueString: room });

    const resource = {
      resourceType: 'Observation',
      meta: { profile: [BED_ASSIGNMENT_PROFILE] },
      identifier: [{ system: BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'activity' }] }],
      code: { coding: [{ system: BED_ASSIGNMENT_CODE_SYSTEM, code: BED_ASSIGNMENT_CODE }], text: '床位指派' },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueString: bedLabel,
      component,
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'bed-assignment 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 身分驗證（identifier＋病人＋本資源，不碰已去識別的 bedLabel free-text）。
    this.assertIdentity(authorized, patientId, idempotencyKey);
    // 🔴 冪等/完整性：比對「去識別後」材料簽章。replay 內容不同→409；新建卻不符→完整性失敗。
    if (!this.materialEqual(authorized, prepared)) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-BED-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'bed-assignment readback integrity mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 單位床位看板：列全租戶床位指派（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（床位管理為機構調度）；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    // 🔴 先做層級拒絕（patient 層不供機構看板），再驗資源 scope → 層級拒絕穩定為 CROSS_PATIENT。
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    this.requireScope(ctx, 'Observation', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Observation', { status: 'final', [sec.key]: sec.value, _sort: '-_lastUpdated' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Observation' || !this.isBedAssignment(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案床位指派紀錄（唯讀；嚴格只回本病人、專屬床位碼）。 */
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
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Observation', {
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
      if (!this.isBedAssignment(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isBedAssignment(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === BED_ASSIGNMENT_CODE_SYSTEM && c.code === BED_ASSIGNMENT_CODE);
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
    if (key === '') throw new BadRequestException('bed-assignment requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private status(value: unknown): BedStatus {
    if (typeof value !== 'string' || !BED_STATUSES.includes(value as BedStatus)) {
      throw new BadRequestException('invalid status (指派狀態白名單外)');
    }
    return value as BedStatus;
  }

  private effectiveDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid effectiveDateTime');
    return value;
  }

  private requiredText(value: unknown, label: string, max: number): string {
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') throw new BadRequestException(`${label} is required`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  /** 身分驗證：readback 為本租戶、本病人、本資源、本冪等鍵（不比對已去識別 free-text）。 */
  private assertIdentity(resource: FhirResource, patientId: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !this.isBedAssignment(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'bed-assignment identity mismatch');
    }
  }

  /** 材料簽章（去識別後）：床位標示＋全部 component（狀態/樓層/房間）。供冪等衝突/完整性比對。 */
  private signature(resource: FhirResource): string {
    const r = resource as {
      valueString?: unknown;
      component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; valueString?: unknown }>;
    };
    const comps = (r.component ?? []).map((c) => {
      const cod = c.code?.coding?.[0];
      return [cod?.system ?? null, cod?.code ?? null, c.valueString ?? null];
    });
    return JSON.stringify([r.valueString ?? null, comps]);
  }

  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.signature(a) === this.signature(b);
  }
}
