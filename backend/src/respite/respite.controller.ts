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
  OBSERVATION_CATEGORY_SYSTEM,
  RESPITE_CODE,
  RESPITE_CODE_SYSTEM,
  RESPITE_IDEMPOTENCY_SYSTEM,
  RESPITE_OUTDOOR_EXTENSION_URL,
  RESPITE_PROFILE,
  RESPITE_SERVICE_SETTINGS,
  RESPITE_SERVICE_SETTING_SYSTEM,
  RespiteServiceSetting,
  SubmitRespiteBody,
} from './respite.contract';

/**
 * 喘息服務紀錄 API（Observation/LtcsRespiteRecord）。記住民喘息服務型態＋時段＋戶外延伸旗標。
 * 病人隔離（patient-compartment）＋租戶＋型態白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback，比照 fall/glucose。
 * 🔴 不記給付碼/金額/額度/部分負擔（紅線，回 Wilson）。
 */
@Controller('respites')
@UseGuards(SmartAuthGuard)
export class RespiteController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createRespite(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitRespiteBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const setting = this.setting(body?.setting);
    const { start, end } = this.period(body?.start, body?.end);
    const outdoorExtension = this.outdoorExtension(body?.outdoorExtension, setting);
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
      meta: { profile: [RESPITE_PROFILE] },
      identifier: [{ system: RESPITE_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'activity' }] }],
      code: { coding: [{ system: RESPITE_CODE_SYSTEM, code: RESPITE_CODE }], text: '喘息服務' },
      subject: { reference: `Patient/${patientId}` },
      effectivePeriod: { start, end },
      component: [{ code: { coding: [{ system: RESPITE_SERVICE_SETTING_SYSTEM, code: setting }] }, valueString: setting }],
      ...(outdoorExtension ? { extension: [{ url: RESPITE_OUTDOOR_EXTENSION_URL, valueBoolean: true }] } : {}),
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${RESPITE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'respite 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Observation', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, setting, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案喘息紀錄（唯讀；嚴格只回本病人、專屬喘息碼）。 */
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
      if (!this.isRespite(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private isRespite(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === RESPITE_CODE_SYSTEM && c.code === RESPITE_CODE);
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
    if (key === '') throw new BadRequestException('respite requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private setting(value: unknown): RespiteServiceSetting {
    if (typeof value !== 'string' || !RESPITE_SERVICE_SETTINGS.includes(value as RespiteServiceSetting)) {
      throw new BadRequestException('invalid setting (喘息服務型態白名單外)');
    }
    return value as RespiteServiceSetting;
  }

  /** 服務時段：start/end 皆必填、須為合法 ISO8601、end 須晚於 start。 */
  private period(startRaw: unknown, endRaw: unknown): { start: string; end: string } {
    if (typeof startRaw !== 'string' || Number.isNaN(Date.parse(startRaw))) throw new BadRequestException('invalid start (需 ISO8601)');
    if (typeof endRaw !== 'string' || Number.isNaN(Date.parse(endRaw))) throw new BadRequestException('invalid end (需 ISO8601)');
    if (Date.parse(endRaw) <= Date.parse(startRaw)) throw new BadRequestException('invalid period (end 須晚於 start)');
    return { start: startRaw, end: endRaw };
  }

  /** 戶外延伸旗標：選填 boolean；true 時僅 setting==='home' 允許（Lane-G：與 home 併用）。 */
  private outdoorExtension(value: unknown, setting: RespiteServiceSetting): boolean {
    if (value === undefined || value === null || value === false) return false;
    if (value !== true) throw new BadRequestException('invalid outdoorExtension (需 boolean)');
    if (setting !== 'home') {
      throw new BadRequestException('outdoorExtension 僅居家喘息（home）可標記（長照3.0 戶外延伸）');
    }
    return true;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private assertReadback(resource: FhirResource, patientId: string, setting: RespiteServiceSetting, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === RESPITE_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const settingOk = row.component?.some((c) =>
      c.code?.coding?.some((x) => x.system === RESPITE_SERVICE_SETTING_SYSTEM && x.code === setting));
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !settingOk
      || !this.isRespite(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'respite readback mismatch');
    }
  }
}
