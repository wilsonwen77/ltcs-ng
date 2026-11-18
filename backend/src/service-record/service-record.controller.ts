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
import { createHash, randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException, FhirUnavailableException } from '../common/authz-error';
import { assertIdempotentContentMatch, contentFingerprint, fingerprintIdentifier } from '../common/idempotency-fingerprint';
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
  CATHETER_QUESTIONS,
  DAY_SERVICE_ENCOUNTER_PROFILE,
  DAY_SERVICE_IDEMPOTENCY_SYSTEM,
  EVV_ASSERTION_EXTENSION_URL,
  EVV_EXTENSION_URL,
  EVV_GEOLOCATION_EXTENSION_URL,
  EVV_SEGMENTS,
  FIELD_RECORD_CODE_SYSTEM,
  FIELD_RECORD_VALUE_SYSTEM,
  SubmitDayServiceUnitBody,
  VITAL_MEASURES,
  VitalMeasure,
  isValidFieldRecord,
  isValidGps,
  validateEvvDateMatch,
  validateEvvOrder,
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

  /**
   * M1 庚：建單（一案一天服務單）＝機構服務員限定；家屬/個案本人（patient-scope）一律 403。
   * 比照 estamp/classspace/vehicle 機構層先擋。只用於 day-unit 建單路徑；讀/列不套（患者可讀自己個案）。
   */
  private rejectPatientScope(ctx: SmartContext): void {
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'service record 建單為機構服務員作業，patient-scope 不得建立');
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

  // =========================================================================
  // CR-11+12「一案一天一張單」：Encounter(當日當案)＋EVV 四段打卡＋GPS＋現場紀錄 Observation。
  // 原子 transaction Bundle（Encounter＋多 Observation 全成功或整體回滾）；冪等＝完整內容指紋。
  // =========================================================================

  @Post('day-unit')
  async createDayUnit(
    @Req() req: Request,
    @Body() body: SubmitDayServiceUnitBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    // 🔴 M1 庚：一案一天建單＝服務員（機構層）限定。家屬/個案本人（patient-scope）建單一律 403，
    // 與純打卡/帶現場紀錄一致（不再因 transaction 內 urn Observation 的 fail-closed 而時過時擋）。
    // 讀/列（listActive）仍允許 patient-scope 看自己個案照護紀錄，不受此擋。
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Encounter', 'c');
    this.requireScope(ctx, 'Observation', 'c');

    const patientId = this.patientId(body?.patientId);
    const serviceDate = this.serviceDate(body?.serviceDate);
    const evv = this.parseEvv(body?.evv, serviceDate);
    const gps = this.parseGps(body?.gps);
    const records = this.parseFieldRecords(body?.fieldRecords);
    const catheter = this.parseCatheter(body?.catheter);
    const vitals = this.parseVitals(body?.vitals);
    const performerId = this.optionalId(body?.performerId, 'performerId');
    const note = this.optionalNote(body?.note);

    // 病人讀回：enforce 租戶＋（patient-scope）compartment（跨租戶/跨病人 fail-closed）。
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    // patient-scope 已於入口 rejectPatientScope 擋下，此處必為 user/system 層（機構服務員）。

    // 冪等：一案一天鍵(sha256(tenant,patient,serviceDate)) + 完整內容指紋。
    const dayKey = createHash('sha256').update(`${ctx.tenant}\u0000${patientId}\u0000${serviceDate}`).digest('hex').slice(0, 32);
    const fingerprint = contentFingerprint(this.fingerprintFields(serviceDate, evv, gps, records, catheter, vitals, performerId, note));
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);

    // 既有一案一天單？命中→內容指紋一致回放(200)、不一致 409；無則原子建立。
    const existingBundle = await this.fhir.search(ctx.tenant, 'Encounter', {
      identifier: `${DAY_SERVICE_IDEMPOTENCY_SYSTEM}|${dayKey}`,
      [sec.key]: sec.value,
    });
    this.assertSearchset(existingBundle);
    const authorizedExisting = this.tenantAuthz.enforce(existingBundle, ctx.tenant);
    const existingEnc = this.firstEncounter(authorizedExisting, patientId);
    if (existingEnc) {
      assertIdempotentContentMatch(existingEnc, fingerprint, 'LTCS-DSU-409-IDEMPOTENCY-CONFLICT', 'LTCS-DSU-409-NO-FINGERPRINT');
      res.status(200);
      return { created: false, encounter: existingEnc, records: this.countRecords(records, catheter, vitals) };
    }

    const effectiveAt = this.effectiveAt(evv, serviceDate);
    const urnEnc = `urn:uuid:${randomUUID()}`;
    const encounter = {
      resourceType: 'Encounter',
      meta: { profile: [DAY_SERVICE_ENCOUNTER_PROFILE] },
      identifier: [{ system: DAY_SERVICE_IDEMPOTENCY_SYSTEM, value: dayKey }, fingerprintIdentifier(fingerprint)],
      status: 'finished',
      class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' },
      subject: { reference: `Patient/${patientId}` },
      ...this.encounterPeriod(evv, serviceDate),
      // 🟠 EVV 時間戳為 client-asserted（客戶端自述），非伺服器/裝置時鐘佐證——誠實標記，與 evv-clock 同層。
      extension: [this.evvExtension(evv, gps), { url: EVV_ASSERTION_EXTENSION_URL, valueCode: 'client-asserted' }],
      ...(performerId ? { participant: [{ individual: { reference: `Practitioner/${performerId}` } }] } : {}),
      ...(note ? { reasonCode: [{ text: note }] } : {}),
    } as FhirResource;

    const ifNoneExist = `identifier=${DAY_SERVICE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(dayKey)}&${sec.key}=${sec.value}`;
    const entries: Array<Record<string, unknown>> = [
      this.txEntry(urnEnc, this.writePipeline.prepare(ctx, encounter), ifNoneExist),
    ];
    for (const { code, value } of records) {
      entries.push(this.txEntry(`urn:uuid:${randomUUID()}`,
        this.writePipeline.prepare(ctx, this.fieldObservation(patientId, urnEnc, effectiveAt, code, value))));
    }
    for (const q of CATHETER_QUESTIONS) {
      if (catheter[q] === undefined) continue;
      entries.push(this.txEntry(`urn:uuid:${randomUUID()}`,
        this.writePipeline.prepare(ctx, this.booleanObservation(patientId, urnEnc, effectiveAt, `catheter-${q}`, catheter[q]!))));
    }
    for (const [measure, value] of vitals) {
      entries.push(this.txEntry(`urn:uuid:${randomUUID()}`,
        this.writePipeline.prepare(ctx, this.vitalObservation(patientId, urnEnc, effectiveAt, measure, value))));
    }

    const bundle = { resourceType: 'Bundle', type: 'transaction', entry: entries } as unknown as FhirResource;
    await this.fhir.transaction(ctx.tenant, bundle);

    // 讀回落地 Encounter（narrow identifier 查詢，穩定）；enforce + compartment + 完整性。
    const landedBundle = await this.fhir.search(ctx.tenant, 'Encounter', {
      identifier: `${DAY_SERVICE_IDEMPOTENCY_SYSTEM}|${dayKey}`,
      [sec.key]: sec.value,
    });
    this.assertSearchset(landedBundle);
    const authorizedLanded = this.tenantAuthz.enforce(landedBundle, ctx.tenant);
    const landed = this.firstEncounter(authorizedLanded, patientId);
    if (!landed) throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'day-unit Encounter 寫入後讀不回（完整性失敗）');
    res.status(201);
    return { created: true, encounter: landed, records: this.countRecords(records, catheter, vitals) };
  }

  // ── day-unit helpers ──

  private serviceDate(value: unknown): string {
    const s = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00+08:00`))) {
      throw new BadRequestException('invalid serviceDate (需 YYYY-MM-DD)');
    }
    return s;
  }

  private parseEvv(value: unknown, serviceDate: string): Record<string, string> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object') throw new BadRequestException('invalid evv');
    const evv = value as Record<string, unknown>;
    const err = validateEvvOrder(evv);
    if (err !== null) throw new BadRequestException(err);
    // 🔴 M2 戊：每段打卡時間的台北曆日必須 === serviceDate（防跨日打卡汙染一案一天單）。
    const dateErr = validateEvvDateMatch(evv, serviceDate);
    if (dateErr !== null) throw new BadRequestException(dateErr);
    const out: Record<string, string> = {};
    for (const seg of EVV_SEGMENTS) {
      const raw = evv[seg];
      if (typeof raw === 'string' && raw.trim() !== '') out[seg] = raw;
    }
    return out;
  }

  private parseGps(value: unknown): Record<string, { lat: number; long: number }> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object') throw new BadRequestException('invalid gps');
    const gps = value as Record<string, unknown>;
    const out: Record<string, { lat: number; long: number }> = {};
    for (const seg of ['carsignin', 'carsignout'] as const) {
      const p = gps[seg];
      if (p === undefined || p === null) continue;
      const point = p as { lat?: unknown; long?: unknown };
      if (!isValidGps(point.lat, point.long)) throw new BadRequestException(`invalid gps.${seg}`);
      out[seg] = { lat: point.lat as number, long: point.long as number };
    }
    return out;
  }

  private parseFieldRecords(value: unknown): Array<{ code: string; value: string }> {
    if (value === undefined || value === null) return [];
    if (typeof value !== 'object') throw new BadRequestException('invalid fieldRecords');
    const out: Array<{ code: string; value: string }> = [];
    for (const [code, v] of Object.entries(value as Record<string, unknown>)) {
      if (!isValidFieldRecord(code, v)) throw new BadRequestException(`invalid fieldRecord ${code}（enum 白名單外）`);
      out.push({ code, value: v as string });
    }
    return out;
  }

  private parseCatheter(value: unknown): Record<string, boolean | undefined> {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object') throw new BadRequestException('invalid catheter');
    const out: Record<string, boolean | undefined> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!(CATHETER_QUESTIONS as readonly string[]).includes(k)) throw new BadRequestException(`invalid catheter question ${k}`);
      if (typeof v !== 'boolean') throw new BadRequestException(`catheter.${k} 須為 boolean`);
      out[k] = v;
    }
    return out;
  }

  private parseVitals(value: unknown): Array<[VitalMeasure, number]> {
    if (value === undefined || value === null) return [];
    if (typeof value !== 'object') throw new BadRequestException('invalid vitals');
    const out: Array<[VitalMeasure, number]> = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!(k in VITAL_MEASURES)) throw new BadRequestException(`invalid vital ${k}`);
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadRequestException(`vital.${k} 須為有限數`);
      out.push([k as VitalMeasure, v]);
    }
    return out;
  }

  private fingerprintFields(
    serviceDate: string, evv: Record<string, string>, gps: Record<string, { lat: number; long: number }>,
    records: Array<{ code: string; value: string }>, catheter: Record<string, boolean | undefined>,
    vitals: Array<[VitalMeasure, number]>, performerId: string | null, note: string | null,
  ): Record<string, string | null> {
    const f: Record<string, string | null> = { serviceDate, performerId, note };
    for (const seg of EVV_SEGMENTS) f[`evv.${seg}`] = evv[seg] ?? null;
    for (const seg of ['carsignin', 'carsignout'] as const) f[`gps.${seg}`] = gps[seg] ? `${gps[seg].lat},${gps[seg].long}` : null;
    for (const { code, value } of [...records].sort((a, b) => a.code.localeCompare(b.code))) f[`rec.${code}`] = value;
    for (const q of CATHETER_QUESTIONS) f[`cath.${q}`] = catheter[q] === undefined ? null : String(catheter[q]);
    for (const [m, v] of [...vitals].sort((a, b) => a[0].localeCompare(b[0]))) f[`vital.${m}`] = String(v);
    return f;
  }

  private effectiveAt(evv: Record<string, string>, serviceDate: string): string {
    return evv.signin ?? evv.carsignin ?? `${serviceDate}T12:00:00+08:00`;
  }

  private encounterPeriod(evv: Record<string, string>, serviceDate: string): { period: { start: string; end?: string } } {
    const start = evv.carsignin ?? evv.signin ?? `${serviceDate}T00:00:00+08:00`;
    const end = evv.carsignout ?? evv.signout;
    return { period: { start, ...(end ? { end } : {}) } };
  }

  private evvExtension(evv: Record<string, string>, gps: Record<string, { lat: number; long: number }>): Record<string, unknown> {
    const sub: Array<Record<string, unknown>> = [];
    for (const seg of EVV_SEGMENTS) {
      if (!evv[seg]) continue;
      const point = gps[seg];
      sub.push({
        url: seg,
        valueDateTime: evv[seg],
        ...(point ? {
          extension: [{
            url: EVV_GEOLOCATION_EXTENSION_URL,
            extension: [{ url: 'latitude', valueDecimal: point.lat }, { url: 'longitude', valueDecimal: point.long }],
          }],
        } : {}),
      });
    }
    return { url: EVV_EXTENSION_URL, extension: sub };
  }

  private fieldObservation(patientId: string, urnEnc: string, effectiveAt: string, code: string, value: string): FhirResource {
    return {
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: FIELD_RECORD_CODE_SYSTEM, code }] },
      subject: { reference: `Patient/${patientId}` },
      encounter: { reference: urnEnc },
      effectiveDateTime: effectiveAt,
      valueCodeableConcept: { coding: [{ system: FIELD_RECORD_VALUE_SYSTEM, code: value }] },
    } as FhirResource;
  }

  private booleanObservation(patientId: string, urnEnc: string, effectiveAt: string, code: string, value: boolean): FhirResource {
    return {
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: FIELD_RECORD_CODE_SYSTEM, code }] },
      subject: { reference: `Patient/${patientId}` },
      encounter: { reference: urnEnc },
      effectiveDateTime: effectiveAt,
      valueBoolean: value,
    } as FhirResource;
  }

  private vitalObservation(patientId: string, urnEnc: string, effectiveAt: string, measure: VitalMeasure, value: number): FhirResource {
    return {
      resourceType: 'Observation', status: 'final',
      code: { coding: [{ system: FIELD_RECORD_CODE_SYSTEM, code: measure }] },
      subject: { reference: `Patient/${patientId}` },
      encounter: { reference: urnEnc },
      effectiveDateTime: effectiveAt,
      valueQuantity: { value, unit: VITAL_MEASURES[measure].unit, system: 'http://unitsofmeasure.org', code: VITAL_MEASURES[measure].unit },
    } as FhirResource;
  }

  private txEntry(fullUrl: string, resource: FhirResource, ifNoneExist?: string): Record<string, unknown> {
    const request: Record<string, unknown> = { method: 'POST', url: (resource as Record<string, unknown>).resourceType };
    if (ifNoneExist) request.ifNoneExist = ifNoneExist;
    return { fullUrl, resource, request };
  }

  private countRecords(
    records: Array<{ code: string; value: string }>, catheter: Record<string, boolean | undefined>, vitals: Array<[VitalMeasure, number]>,
  ): number {
    return records.length + Object.values(catheter).filter((v) => v !== undefined).length + vitals.length;
  }

  private firstEncounter(bundle: FhirResource, patientId: string): FhirResource | null {
    for (const entry of this.entriesOf(bundle)) {
      const r = entry.resource as (FhirResource & { subject?: { reference?: unknown } }) | undefined;
      if (r && r.resourceType === 'Encounter' && r.subject?.reference === `Patient/${patientId}`) return r;
    }
    return null;
  }

  /** 嚴驗下游為 searchset Bundle；malformed（非 searchset/entry 非陣列）→ 503，不得吞成假空。 */
  private assertSearchset(bundle: FhirResource): void {
    const b = bundle as { resourceType?: unknown; type?: unknown; entry?: unknown };
    if (b.resourceType !== 'Bundle' || b.type !== 'searchset') {
      throw new FhirUnavailableException('day-unit: upstream is not a searchset Bundle');
    }
    if (b.entry !== undefined && !Array.isArray(b.entry)) {
      throw new FhirUnavailableException('day-unit: Bundle.entry present but not an array');
    }
  }
}
