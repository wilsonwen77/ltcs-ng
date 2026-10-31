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
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { hasPatientScope, scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  APPOINTMENT_ACTIVE_STATUSES,
  APPOINTMENT_IDEMPOTENCY_SYSTEM,
  APPOINTMENT_PROFILE,
  APPOINTMENT_REQUEST_FP_SYSTEM,
  APPOINTMENT_SERVICE_SYSTEM,
  APPOINTMENT_SERVICES,
  APPOINTMENT_STATUSES,
  AppointmentService,
  AppointmentStatus,
  SubmitAppointmentBody,
} from './appointment.contract';

/**
 * 排班／服務預約 API（FHIR Appointment/LtcsAppointment）。登記住民×照服員×時段×狀態。
 * 病人隔離＋租戶＋狀態白名單硬擋＋profile 辨識＋Idempotency-Key＋readback（請求指紋＋整資源完整性）。
 * 🔴 時段衝突：同一照服員或同一住民，時間重疊的「生效」預約不得重複排（409）。
 */
@Controller('appointments')
@UseGuards(SmartAuthGuard)
export class AppointmentController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createAppointment(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitAppointmentBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Appointment', 'r');
    this.requireScope(ctx, 'Appointment', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const practitionerId = this.practitionerId(body?.practitionerId);
    const status = this.status(body?.status);
    const { start, end } = this.window(body?.start, body?.end);
    const service = this.service(body?.service);
    const note = this.optionalText(body?.note, 'note', 1000);
    // 🔴 請求指紋：只納客戶端明確提供的冪等內容（start/end 為必填客戶端值，無 now() 問題）。
    const requestFp = this.requestFingerprint({ patientId, practitionerId, start, end, status, service, note });

    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }

    // 🔴 時段衝突檢查（建立前）：同租戶生效預約中，排除「本冪等鍵自身」（重放不誤判），
    //   凡同一照服員或同一住民且時間重疊者→409。epoch 比較（非字串），時區安全。
    //   ⚠️ 殘留（M-1，架構固有、已升 Wilson 裁定）：此為「先查再建」非原子流程，conditionalCreate
    //   的 ifNoneExist 僅綁 Idempotency-Key 唯一、不含時段區間約束。兩個「不同 key、同照服員/住民、
    //   時段重疊」的請求並發進來時，可能都通過前置檢查而雙雙落地（並發雙排）。真正的原子性需 HAPI/DB
    //   端區間互斥約束（BFF 層無法僅靠 conditionalCreate 表達範圍唯一）。故本防護在「序列請求」下成立、
    //   在「高並發同時段」下不保證——不得宣稱並發安全。
    await this.assertNoConflict(ctx, { patientId, practitionerId, start, end, idempotencyKey });

    const resource = {
      resourceType: 'Appointment',
      meta: { profile: [APPOINTMENT_PROFILE] },
      identifier: [
        { system: APPOINTMENT_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        { system: APPOINTMENT_REQUEST_FP_SYSTEM, value: requestFp },
      ],
      status,
      ...(service
        ? { serviceType: [{ coding: [{ system: APPOINTMENT_SERVICE_SYSTEM, code: service }] }] }
        : {}),
      start,
      end,
      participant: [
        { actor: { reference: `Patient/${patientId}` }, status: 'accepted' },
        { actor: { reference: `Practitioner/${practitionerId}` }, status: 'accepted' },
      ],
      ...(note ? { comment: note } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${APPOINTMENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Appointment', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'appointment 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Appointment', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    // m-1：對齊藍本，用共用 enforcePatientScope（遞迴掃所有 Patient 參照、任一非 launch 即擋），
    //   比僅驗「含 launch」的弱檢查更嚴。Appointment 的病人在 participant.actor、無 subject 欄位，
    //   SUBJECT_FIELDS 不觸發，patientRefs 仍抓得到 participant 的 Patient/launch。
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertIdentity(authorized, patientId, practitionerId, idempotencyKey);
    // 🔴 冪等：比對「客戶端原始請求指紋」。replay(created=false) 指紋不同→409；新建卻不符→完整性失敗。
    const storedFp = this.storedFingerprint(authorized);
    if (storedFp !== requestFp) {
      if (!created) {
        throw new ConflictException({ code: 'LTCS-APPT-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' });
      }
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'appointment readback integrity mismatch');
    }
    // 🔴 落地完整性（created 與 replay 皆驗）：整資源＝我方 expected（防保留指紋卻竄改材料欄位）。
    //   Appointment 的 start/end 皆為客戶端值、無伺服器 now() 預設，故 expected＝prepared 直接比對。
    const expected = JSON.parse(JSON.stringify(prepared)) as unknown as FhirResource;
    if (!this.materialEqual(authorized, expected)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'appointment readback material mismatch');
    }
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 排班看板：列全租戶生效預約（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（排班為機構調度）；patient 層一律 403。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'appointment board is not available to patient-scope');
    }
    this.requireScope(ctx, 'Appointment', 'r');
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Appointment', {
      status: APPOINTMENT_ACTIVE_STATUSES.join(','),
      [sec.key]: sec.value,
      _sort: 'date',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Appointment' || !this.isLtcsAppointment(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案預約（唯讀；嚴格只回本病人、本機構 ltcs 預約）。 */
  @Get('by-patient')
  async listByPatient(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Appointment', 'r');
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
    const bundle = await this.fhir.searchAll(ctx.tenant, 'Appointment', {
      actor: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: 'date',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    // m-2：對齊藍本，patient-scope 時對整個 bundle 再跑一次 enforcePatientScope（縱深防禦，
    //   防下游夾帶他病人預約）。user/system 層不受限（機構查任一住民）。
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Appointment') continue;
      if (!this.isLtcsAppointment(r)) continue;
      if (!this.participantHasPatient(r, patientId)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  /**
   * 時段衝突硬擋：掃同租戶「生效狀態」ltcs 預約，排除本冪等鍵自身；凡同一照服員或同一住民
   * 且時間重疊（s1<e2 && s2<e1，epoch 比較）者，擲 409。
   */
  private async assertNoConflict(
    ctx: SmartContext,
    input: { patientId: string; practitionerId: string; start: string; end: string; idempotencyKey: string },
  ): Promise<void> {
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 🔴 改用 actor 查詢（integration.hapi 實證：真 HAPI 下 `status` 三值逗號 OR ＋ _security 分區組合
    //   回空＝情況 A，衝突漏偵測→201）。by-patient 已證 `actor`+_security 可靠。分兩次單值查
    //   （照服員、住民，避免逗號 OR），合併去重；「生效狀態」改在程式層過濾（Fake 與真 HAPI 一致）。
    const relevant = new Map<string, FhirResource>();
    for (const actor of [`Practitioner/${input.practitionerId}`, `Patient/${input.patientId}`]) {
      const bundle = await this.fhir.searchAll(ctx.tenant, 'Appointment', { actor, [sec.key]: sec.value });
      const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
      for (const entry of this.entriesOf(authorizedBundle)) {
        const r = entry.resource as FhirResource | undefined;
        if (r && r.resourceType === 'Appointment' && typeof r.id === 'string') relevant.set(r.id, r);
      }
    }
    const newStart = Date.parse(input.start);
    const newEnd = Date.parse(input.end);
    for (const r of relevant.values()) {
      if (!this.isLtcsAppointment(r)) continue;
      // 生效狀態才佔時段（cancelled/noshow 不算）；程式層過濾取代原 status 查詢參數。
      const st = (r as { status?: unknown }).status;
      if (typeof st !== 'string' || !(APPOINTMENT_ACTIVE_STATUSES as readonly string[]).includes(st)) continue;
      // 排除本冪等鍵自身（重放不應與自己衝突）。
      if (this.hasIdempotencyKey(r, input.idempotencyKey)) continue;
      const exStart = Date.parse(String((r as { start?: unknown }).start ?? ''));
      const exEnd = Date.parse(String((r as { end?: unknown }).end ?? ''));
      if (Number.isNaN(exStart) || Number.isNaN(exEnd)) continue;
      const overlap = newStart < exEnd && exStart < newEnd;
      if (!overlap) continue;
      const samePractitioner = this.participantHasActor(r, `Practitioner/${input.practitionerId}`);
      const samePatient = this.participantHasActor(r, `Patient/${input.patientId}`);
      if (samePractitioner || samePatient) {
        throw new ConflictException({
          code: 'LTCS-APPT-409-TIME-CONFLICT',
          message: samePractitioner ? '照服員該時段已有預約' : '住民該時段已有預約',
        });
      }
    }
  }

  private isLtcsAppointment(resource: FhirResource): boolean {
    const profiles = (resource as { meta?: { profile?: unknown } }).meta?.profile;
    return Array.isArray(profiles) && profiles.includes(APPOINTMENT_PROFILE);
  }

  private participantHasActor(resource: FhirResource, reference: string): boolean {
    const parts = (resource as { participant?: Array<{ actor?: { reference?: unknown } }> }).participant ?? [];
    return parts.some((p) => p.actor?.reference === reference);
  }

  private participantHasPatient(resource: FhirResource, patientId: string): boolean {
    return this.participantHasActor(resource, `Patient/${patientId}`);
  }

  private hasIdempotencyKey(resource: FhirResource, key: string): boolean {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    return ids.some((i) => i.system === APPOINTMENT_IDEMPOTENCY_SYSTEM && i.value === key);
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
    if (key === '') throw new BadRequestException('appointment requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private practitionerId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid practitionerId');
    return id;
  }

  private status(value: unknown): AppointmentStatus {
    if (typeof value !== 'string' || !APPOINTMENT_STATUSES.includes(value as AppointmentStatus)) {
      throw new BadRequestException('invalid status (預約狀態白名單外)');
    }
    return value as AppointmentStatus;
  }

  private service(value: unknown): AppointmentService | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !APPOINTMENT_SERVICES.includes(value as AppointmentService)) {
      throw new BadRequestException('invalid service (服務類型白名單外)');
    }
    return value as AppointmentService;
  }

  /** start/end 皆必填 ISO8601，end 須嚴格晚於 start（epoch 比較）。 */
  private window(startRaw: unknown, endRaw: unknown): { start: string; end: string } {
    if (typeof startRaw !== 'string' || Number.isNaN(Date.parse(startRaw))) throw new BadRequestException('invalid start');
    if (typeof endRaw !== 'string' || Number.isNaN(Date.parse(endRaw))) throw new BadRequestException('invalid end');
    if (Date.parse(endRaw) <= Date.parse(startRaw)) throw new BadRequestException('end must be after start');
    return { start: startRaw, end: endRaw };
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  /** 身分驗證：readback 為本租戶、本病人＋照服員參與、本冪等鍵的 ltcs 預約。 */
  private assertIdentity(resource: FhirResource, patientId: string, practitionerId: string, idempotencyKey: string): void {
    const identifierOk = this.hasIdempotencyKey(resource, idempotencyKey);
    if (
      resource.resourceType !== 'Appointment'
      || !this.participantHasActor(resource, `Patient/${patientId}`)
      || !this.participantHasActor(resource, `Practitioner/${practitionerId}`)
      || !identifierOk
      || !this.isLtcsAppointment(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'appointment identity mismatch');
    }
  }

  /**
   * 客戶端原始請求指紋（sha256 hex）：涵蓋所有客戶端可控的冪等內容——住民、照服員、時段、
   * 狀態、服務、備註。用於同 Idempotency-Key 重放時比對內容是否一致。
   */
  private requestFingerprint(input: {
    patientId: string; practitionerId: string; start: string; end: string;
    status: string; service: string | null; note: string | null;
  }): string {
    const canonical = JSON.stringify([
      input.patientId, input.practitionerId, input.start, input.end,
      input.status, input.service, input.note,
    ]);
    return createHash('sha256').update(canonical).digest('hex');
  }

  /** 取已落地資源上的請求指紋 identifier 值；缺回空字串（視為不符）。 */
  private storedFingerprint(resource: FhirResource): string {
    const ids = (resource as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === APPOINTMENT_REQUEST_FP_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /**
   * 落地材料正規化：比對「整個 prepared 資源」而非手挑欄位，結構上杜絕覆蓋缺口。
   * 只去除真正由伺服器生成者（id、meta.versionId、meta.lastUpdated）；保留 meta.profile（竄改須偵測）
   * 與 meta.security（另由 enforce 把關），再以「鍵遞迴排序」正規化 JSON，陣列順序保留。
   */
  private materialCanonical(resource: FhirResource): string {
    const clone = JSON.parse(JSON.stringify(resource)) as Record<string, unknown>;
    delete clone.id;
    if (clone.meta && typeof clone.meta === 'object') {
      const meta = clone.meta as Record<string, unknown>;
      delete meta.versionId;
      delete meta.lastUpdated;
      delete meta.source; // 🔴 真 HAPI 自動加 meta.source（伺服器生成、與 id/versionId/lastUpdated 同類）；不 strip 會誤判 material mismatch→403（integration.hapi 實證 LTCS-AUTHZ-014）
    }
    return this.canonicalize(clone);
  }

  /** 遞迴正規化：物件鍵排序後序列化；陣列保留順序；原始值原樣。 */
  private canonicalize(node: unknown): string {
    if (node === null || typeof node !== 'object') return JSON.stringify(node);
    if (Array.isArray(node)) return `[${node.map((n) => this.canonicalize(n)).join(',')}]`;
    const obj = node as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${this.canonicalize(obj[k])}`).join(',')}}`;
  }

  /** 落地材料是否＝我方 prepared（防下游竄改任何材料欄位卻保留指紋）。 */
  private materialEqual(a: FhirResource, b: FhirResource): boolean {
    return this.materialCanonical(a) === this.materialCanonical(b);
  }
}
