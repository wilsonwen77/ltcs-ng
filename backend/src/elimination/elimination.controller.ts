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
  CONTINENCE_STATES,
  ContinenceState,
  ELIMINATION_CODE,
  ELIMINATION_CODE_SYSTEM,
  ELIMINATION_IDEMPOTENCY_SYSTEM,
  ELIMINATION_KINDS,
  ELIMINATION_PROFILE,
  ELIMINATION_TRAITS,
  ELIMINATION_TRAIT_SYSTEM,
  EliminationKind,
  EliminationTrait,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitEliminationBody,
} from './elimination.contract';

const CONTINENCE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-continence';

/**
 * 排泄照護紀錄 API（Observation/LtcsEliminationRecord）。記住民排便/排尿型態與失禁註記。
 * 病人隔離＋租戶＋種類/性狀白名單硬擋＋種類×性狀一致性＋專屬碼辨識＋Idempotency-Key＋readback。
 */
@Controller('eliminations')
@UseGuards(SmartAuthGuard)
export class EliminationController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createElimination(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitEliminationBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const kind = this.kind(body?.kind);
    const trait = this.trait(body?.trait, kind);
    const continence = this.continence(body?.continence);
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
      meta: { profile: [ELIMINATION_PROFILE] },
      identifier: [{ system: ELIMINATION_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'activity' }] }],
      code: { coding: [{ system: ELIMINATION_CODE_SYSTEM, code: ELIMINATION_CODE }], text: '排泄照護' },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueString: kind,
      component: [
        { code: { coding: [{ system: ELIMINATION_TRAIT_SYSTEM, code: trait }] }, valueString: trait },
        { code: { coding: [{ system: CONTINENCE_SYSTEM, code: continence }] }, valueString: continence },
      ],
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${ELIMINATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'elimination 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, kind, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 單位排泄照護看板：列全租戶排泄紀錄（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（便祕/失禁追蹤為照護品質）；patient 層一律 403。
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
      if (!r || r.resourceType !== 'Observation' || !this.isElimination(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案排泄紀錄（唯讀；嚴格只回本病人、專屬排泄碼）。 */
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
      if (!this.isElimination(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isElimination(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === ELIMINATION_CODE_SYSTEM && c.code === ELIMINATION_CODE);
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
    if (key === '') throw new BadRequestException('elimination requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private kind(value: unknown): EliminationKind {
    if (typeof value !== 'string' || !ELIMINATION_KINDS.includes(value as EliminationKind)) {
      throw new BadRequestException('invalid kind (排泄種類白名單外)');
    }
    return value as EliminationKind;
  }

  private trait(value: unknown, kind: EliminationKind): EliminationTrait {
    if (typeof value !== 'string' || !ELIMINATION_TRAITS.includes(value as EliminationTrait)) {
      throw new BadRequestException('invalid trait (性狀白名單外)');
    }
    const t = value as EliminationTrait;
    if (t === 'none') return t;
    const isStool = t.startsWith('stool-');
    const isUrine = t.startsWith('urine-');
    if (kind === 'bowel' && !isStool) {
      throw new BadRequestException({ code: 'LTCS-ELIM-400-KIND-TRAIT-MISMATCH', message: '排便須配糞便性狀' });
    }
    if (kind === 'urine' && !isUrine) {
      throw new BadRequestException({ code: 'LTCS-ELIM-400-KIND-TRAIT-MISMATCH', message: '排尿須配尿液性狀' });
    }
    return t;
  }

  private continence(value: unknown): ContinenceState {
    if (value === undefined || value === null || value === '') return 'continent';
    if (typeof value !== 'string' || !CONTINENCE_STATES.includes(value as ContinenceState)) {
      throw new BadRequestException('invalid continence (失禁註記白名單外)');
    }
    return value as ContinenceState;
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

  private assertReadback(resource: FhirResource, patientId: string, kind: EliminationKind, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      valueString?: unknown;
    };
    const identifierOk = row.identifier?.some((i) => i.system === ELIMINATION_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || row.valueString !== kind
      || !this.isElimination(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'elimination readback mismatch');
    }
  }
}
