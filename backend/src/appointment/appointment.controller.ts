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
  APPOINTMENT_SLOT_LOCK_CODE_SYSTEM,
  APPOINTMENT_SLOT_LOCK_IDENTIFIER_SYSTEM,
  APPOINTMENT_SLOT_LOCK_OWNER_SYSTEM,
  APPOINTMENT_SLOT_MINUTES,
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

    // 🔴 時段衝突檢查（建立前）：原子鎖票法——不靠搜尋（真 HAPI 實證：分區下 _security 搜尋於
    //   「剛寫入」瞬間間歇回空、非確定性，導致衝突漏偵測）。改對「照服員×格」「住民×格」各取一張
    //   FHIR Basic 鎖，鎖的唯一鍵用 conditionalCreate(ifNoneExist) 原子建立：created=true＝本次取得、
    //   created=false 且擁有者非本 key＝衝突（回滾本次已取得的鎖後擲 409）。取鎖成功才建立 Appointment。
    await this.acquireSlotLocks(ctx, { patientId, practitionerId, start, end, status, idempotencyKey });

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
   * 一筆預約 [start,end)（半開、end 不含）覆蓋的 15 分格索引（含兩端）。
   * slotIndex(ms)=Math.floor(ms/(15*60*1000))；範圍＝slotIndex(start) ～ slotIndex(end-1ms)。
   * window() 已保證 end>start，故 end-1ms >= start、last>=first，必回至少一格。
   */
  private appointmentSlotIndexes(start: string, end: string): number[] {
    const slotMs = APPOINTMENT_SLOT_MINUTES * 60 * 1000;
    const first = Math.floor(Date.parse(start) / slotMs);
    const last = Math.floor((Date.parse(end) - 1) / slotMs);
    const out: number[] = [];
    for (let i = first; i <= last; i += 1) out.push(i);
    return out;
  }

  /**
   * 🔴 原子鎖票式時段互斥（取代搜尋式 assertNoConflict）。
   *
   * 並發正確性：對「照服員×格」「住民×格」的每一張鎖，用 FHIR Basic 的決定性唯一鍵
   * （identifier = `${actorRef}:${slotIndex}`）＋ conditionalCreate(ifNoneExist) 原子建立。
   * - 為何原子：HAPI 的 conditionalCreate(ifNoneExist) 是伺服器端 compare-and-set，同一唯一鍵
   *   在並發下只有一個請求能 created=true，其餘必 created=false 拿到既有鎖——不靠「先查再建」，
   *   故無搜尋間歇回空的漏偵測窗口（真 HAPI 實證：_security 搜尋剛寫入瞬間非確定）。
   * - 衝突如何保證回滾：本次新建（created=true）的鎖逐一記入 acquiredThisRequest；一旦遇到
   *   他人擁有的鎖（衝突），先把 acquiredThisRequest 全部 delete 再擲 409，不留半套佔格。
   * - 重放如何辨識：既有鎖（created=false）讀其 OWNER identifier；owner===本 Idempotency-Key＝
   *   本預約自己先前取得（重放），視為非衝突、繼續；owner 不同才是真衝突。
   *
   * 僅「生效狀態」（proposed/booked/arrived）才取鎖；cancelled/noshow/fulfilled 不取鎖、不佔格。
   *
   * ⚠️ 殘留（已知、本任務範圍外）：目前無 cancel/update 端點，生效預約被取消時鎖不會自動釋放
   *   （slot 仍被佔），待日後 cancel/update 端點做鎖回收。本任務只做「建立時取鎖＋衝突回滾＋重放辨識」。
   * ⚠️ 殘留：15 分精度＝同格視為衝突（近似）；長照服務 ≥30 分足夠。
   * ⚠️ 殘留（控制中樞硬審補記）：鎖取得成功後、若後續 Appointment 建立/讀回步驟失敗（如 materialEqual
   *   403 竄改、HAPI 錯），本次已取得的鎖不會回滾→孤兒鎖佔格。以「同 Idempotency-Key 重試」可復原
   *   （owner 認得自己、重放視為非衝突續建）；屬低頻（僅建立後段失敗）且可復原，列殘留不阻擋。
   */
  private async acquireSlotLocks(
    ctx: SmartContext,
    input: {
      patientId: string; practitionerId: string; start: string; end: string;
      status: AppointmentStatus; idempotencyKey: string;
    },
  ): Promise<void> {
    // 非生效狀態不佔格（cancelled/noshow/fulfilled）→ 直接跳過衝突檢查。
    if (!(APPOINTMENT_ACTIVE_STATUSES as readonly string[]).includes(input.status)) return;

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const slotIndexes = this.appointmentSlotIndexes(input.start, input.end);
    // actors 順序固定：先照服員、後住民（回滾測試依賴此順序：住民衝突時照服員已取得的鎖須被回滾）。
    const actors = [`Practitioner/${input.practitionerId}`, `Patient/${input.patientId}`];
    // 本請求本次「新取得」的鎖（created=true）；衝突時全部回滾。
    const acquiredThisRequest: FhirResource[] = [];

    for (const actorRef of actors) {
      for (const slotIndex of slotIndexes) {
        const lockKey = `${actorRef}:${slotIndex}`;
        const lock = {
          resourceType: 'Basic',
          code: { coding: [{ system: APPOINTMENT_SLOT_LOCK_CODE_SYSTEM, code: 'appointment-slot-lock' }] },
          identifier: [
            { system: APPOINTMENT_SLOT_LOCK_IDENTIFIER_SYSTEM, value: lockKey },
            { system: APPOINTMENT_SLOT_LOCK_OWNER_SYSTEM, value: input.idempotencyKey },
          ],
        } as FhirResource;
        const preparedLock = this.writePipeline.prepare(ctx, lock);
        const ifNoneExist =
          `identifier=${APPOINTMENT_SLOT_LOCK_IDENTIFIER_SYSTEM}|${encodeURIComponent(lockKey)}`
          + `&${sec.key}=${sec.value}`;
        const { resource: existing, created } = await this.fhir.conditionalCreate(
          ctx.tenant, 'Basic', preparedLock, ifNoneExist,
        );
        if (created) {
          acquiredThisRequest.push(existing);
          continue;
        }
        // created=false：已存在的鎖。讀其 OWNER identifier 判斷是否為本預約自己重放。
        const owner = this.lockOwner(existing);
        if (owner === input.idempotencyKey) continue; // 自己重放→非衝突
        // 他人擁有→衝突：先回滾本次已新建的鎖，再擲 409。
        await this.rollbackLocks(ctx, acquiredThisRequest);
        throw new ConflictException({
          code: 'LTCS-APPT-409-TIME-CONFLICT',
          message: actorRef.startsWith('Practitioner') ? '照服員該時段已有預約' : '住民該時段已有預約',
        });
      }
    }
  }

  /** 讀時段鎖的擁有者（OWNER identifier 值）；缺回空字串（視為非自己）。 */
  private lockOwner(lock: FhirResource): string {
    const ids = (lock as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier ?? [];
    const hit = ids.find((i) => i.system === APPOINTMENT_SLOT_LOCK_OWNER_SYSTEM && typeof i.value === 'string');
    return hit && typeof hit.value === 'string' ? hit.value : '';
  }

  /** 回滾：刪除本請求新取得的鎖（衝突時呼叫，避免半套佔格）。逐一 delete，缺 id 跳過。 */
  private async rollbackLocks(ctx: SmartContext, locks: FhirResource[]): Promise<void> {
    for (const lock of locks) {
      const id = typeof lock.id === 'string' ? lock.id : '';
      if (id) await this.fhir.delete(ctx.tenant, 'Basic', id);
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
