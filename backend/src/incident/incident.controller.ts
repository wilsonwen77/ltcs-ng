import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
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
  INCIDENT_ACCIDENT_CATEGORIES,
  INCIDENT_ACCIDENT_CATEGORY_DISPLAY,
  INCIDENT_ACCIDENT_CATEGORY_SYSTEM,
  INCIDENT_ACTION_CODE,
  INCIDENT_ACTION_SYSTEM,
  INCIDENT_EXT_ASSESSMENT_DATE,
  INCIDENT_EXT_ASSESSOR,
  INCIDENT_EXT_FOLLOWUP,
  INCIDENT_EXT_FOLLOWUP_DATE,
  INCIDENT_EXT_IMPROVEMENT,
  INCIDENT_EXT_ROOT_CAUSE,
  INCIDENT_EXT_SUPERVISOR,
  INCIDENT_INJURY_SEVERITIES,
  INCIDENT_INJURY_SEVERITY_DISPLAY,
  INCIDENT_INJURY_SEVERITY_SYSTEM,
  IncidentAccidentCategory,
  IncidentInjurySeverity,
  INCIDENT_BODYSITE_COORD_CODE,
  INCIDENT_BODYSITE_COORD_SYSTEM,
  INCIDENT_BODYSITE_SYSTEM,
  INCIDENT_BODYSITES,
  INCIDENT_CODE,
  INCIDENT_CODE_SYSTEM,
  INCIDENT_ESCALATE_DEFAULT_MINUTES,
  INCIDENT_ESCALATE_MAX_MINUTES,
  INCIDENT_ESCALATE_MIN_MINUTES,
  INCIDENT_GPS_CODE,
  INCIDENT_GPS_SYSTEM,
  INCIDENT_IDEMPOTENCY_SYSTEM,
  INCIDENT_LOCATION_SYSTEM,
  INCIDENT_LOCATIONS,
  INCIDENT_NOTIFY_ROLE_SYSTEM,
  INCIDENT_NOTIFY_ROLES,
  INCIDENT_PROFILE,
  INCIDENT_SEVERITIES,
  INCIDENT_TASK_BUSINESS_ACK,
  INCIDENT_TASK_BUSINESS_AWAITING,
  INCIDENT_TASK_CODE,
  INCIDENT_TASK_CODE_SYSTEM,
  INCIDENT_TASK_IDEMPOTENCY_SYSTEM,
  INCIDENT_TASK_PROFILE,
  INCIDENT_TYPE_SYSTEM,
  INCIDENT_TYPES,
  INCIDENT_VOICE_CODE,
  INCIDENT_VOICE_SYSTEM,
  IncidentBodySite,
  IncidentLocation,
  IncidentNotifyRole,
  IncidentSeverity,
  IncidentType,
  OBSERVATION_CATEGORY_SYSTEM,
  SubmitIncidentBody,
} from './incident.contract';

/** CR-17 法規事件單欄位（法規單模式解析結果）。 */
interface RegulatoryFields {
  accidentCategory: IncidentAccidentCategory;
  injurySeverity: IncidentInjurySeverity;
  assessorId: string;
  assessmentDate: string;
  followUp: string | null;
  followUpDate: string | null;
  rootCauseAnalysis: string | null;
  improvement: string | null;
  supervisorId: string | null;
}

/**
 * 意外快報 API（Observation/LtcsIncident）。一鍵意外快報＋自動建內部通知 Task（② 事件編排）。
 * 病人隔離（patient-compartment）＋租戶＋類型/嚴重度/地點/部位白名單硬擋＋專屬碼辨識＋Idempotency-Key＋readback。
 * 🔴 未選類型/住民 fail-closed；Task 僅內部通知，無對外送出（法定通報＝另案 L 紅線）。
 */
@Controller('incidents')
@UseGuards(SmartAuthGuard)
export class IncidentController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createIncident(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitIncidentBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Observation', 'r');
    this.requireScope(ctx, 'Observation', 'c');
    this.requireScope(ctx, 'Task', 'c'); // ② 自動建通知 Task 需 Task.c（fail-closed）

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const incidentType = this.incidentType(body?.incidentType);
    const severity = this.severity(body?.severity);
    const where = this.optionalLocation(body?.where);
    const gps = this.optionalGps(body?.gpsLat, body?.gpsLng);
    const bodySite = this.optionalBodySite(body?.bodySite);
    const coord = this.optionalCoord(body?.bodySiteX, body?.bodySiteY, bodySite);
    const narrative = this.optionalText(body?.narrative, 'narrative', 2000);
    const actionTaken = this.optionalText(body?.actionTaken, 'actionTaken', 2000);
    const voiceTranscript = this.optionalText(body?.voiceTranscript, 'voiceTranscript', 4000);
    const photoId = this.optionalId(body?.photoDocumentReferenceId, 'photoDocumentReferenceId');
    const encounterId = this.optionalId(body?.encounterId, 'encounterId');
    const effectiveDateTime = this.effectiveDateTime(body?.effectiveDateTime);
    const notifyRole = this.notifyRole(body?.notifyRole);
    const escalateAfterMinutes = this.escalateMinutes(body?.escalateAfterMinutes);
    const who = typeof ctx.subject === 'string' && ctx.subject.trim() !== '' ? ctx.subject.trim() : 'unknown';
    // CR-17 法規事件單欄位（法規單模式：提供任一即觸發、事件類別/嚴重度/評估人員/評估日期 必填）。
    const reg = this.parseRegulatory(body);
    // 控制方採納：法規單模式下「發生日期/時間」改明確必填、不預設當下（意外常非當下回填，法規要求確切發生時刻）；
    // 快捷①②模式維持 auto-stamp=now 便利不變。
    if (reg && (body?.effectiveDateTime === undefined || body?.effectiveDateTime === null || body?.effectiveDateTime === '')) {
      throw new BadRequestException('法規事件單模式需明確填寫發生日期與時間（effectiveDateTime，不可留空預設當下）');
    }

    await this.assertPatient(ctx, patientId);

    // 組 component（類型必帶；其餘選填）。
    const component: Array<Record<string, unknown>> = [
      { code: { coding: [{ system: INCIDENT_TYPE_SYSTEM, code: incidentType }] }, valueString: incidentType },
    ];
    if (where) component.push({ code: { coding: [{ system: INCIDENT_LOCATION_SYSTEM, code: where }] }, valueString: where });
    if (gps) component.push({ code: { coding: [{ system: INCIDENT_GPS_SYSTEM, code: INCIDENT_GPS_CODE }] }, valueString: gps });
    if (coord) component.push({ code: { coding: [{ system: INCIDENT_BODYSITE_COORD_SYSTEM, code: INCIDENT_BODYSITE_COORD_CODE }] }, valueString: coord });
    if (actionTaken) component.push({ code: { coding: [{ system: INCIDENT_ACTION_SYSTEM, code: INCIDENT_ACTION_CODE }] }, valueString: actionTaken });
    if (voiceTranscript) component.push({ code: { coding: [{ system: INCIDENT_VOICE_SYSTEM, code: INCIDENT_VOICE_CODE }] }, valueString: voiceTranscript });
    if (reg) {
      component.push({ code: { coding: [{ system: INCIDENT_ACCIDENT_CATEGORY_SYSTEM, code: reg.accidentCategory, display: INCIDENT_ACCIDENT_CATEGORY_DISPLAY[reg.accidentCategory] }] }, valueString: reg.accidentCategory });
      component.push({ code: { coding: [{ system: INCIDENT_INJURY_SEVERITY_SYSTEM, code: reg.injurySeverity, display: INCIDENT_INJURY_SEVERITY_DISPLAY[reg.injurySeverity] }] }, valueString: reg.injurySeverity });
    }
    const extension = reg ? this.buildRegulatoryExtensions(reg) : [];

    const resource = {
      resourceType: 'Observation',
      meta: { profile: [INCIDENT_PROFILE] },
      identifier: [{ system: INCIDENT_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'final',
      category: [{ coding: [{ system: OBSERVATION_CATEGORY_SYSTEM, code: 'exam' }] }],
      code: { coding: [{ system: INCIDENT_CODE_SYSTEM, code: INCIDENT_CODE }], text: '意外快報' },
      subject: { reference: `Patient/${patientId}` },
      effectiveDateTime,
      valueString: severity,
      performer: [{ display: who }], // 自動蓋章 who（稽核；去識別管線不視為個資自由文字）
      component,
      ...(bodySite ? { bodySite: { coding: [{ system: INCIDENT_BODYSITE_SYSTEM, code: bodySite }] } } : {}),
      ...(encounterId ? { encounter: { reference: `Encounter/${encounterId}` } } : {}),
      ...(photoId ? { derivedFrom: [{ reference: `DocumentReference/${photoId}` }] } : {}),
      ...(narrative ? { note: [{ text: narrative }] } : {}),
      ...(extension.length ? { extension } : {}),
    } as FhirResource;

    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${INCIDENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Observation', prepared, ifNoneExist);

    const incidentId = this.landedId(landed, 'incident');
    const readback = await this.fhir.read(ctx.tenant, 'Observation', incidentId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 🔴 Major-2 修：冪等語意＝同 key 命中既有筆時，若送入內容(類型/嚴重度)與既有不符＝同鍵不同內容衝突→409，
    // 不得靜默回舊筆。相同內容的重放仍回 200 既有筆（真冪等）。
    if (!created) this.assertIdempotentContentMatch(authorized, incidentType, severity, reg);
    this.assertReadback(authorized, patientId, incidentType, severity, idempotencyKey);

    // ② 事件編排層：自動建內部通知 Task（冪等綁同一 incident key，重放不重複建）。
    const task = await this.createNotifyTask(ctx, {
      patientId,
      incidentId,
      incidentType,
      severity,
      injurySeverity: reg?.injurySeverity,
      notifyRole,
      escalateAfterMinutes,
      idempotencyKey,
    });

    res.status(created ? 201 : 200);
    return { created, resource: authorized, task };
  }

  /**
   * 建立意外內部通知 Task（② 事件編排）。
   * 升級計時器：restriction.period.end = now + N 分鐘；businessStatus=awaiting-ack（狀態機骨架）。
   * 🔴 僅機構內部通知，無對外 outbox；嚴重度 moderate/severe→urgent。冪等綁 incident key。
   */
  private async createNotifyTask(
    ctx: SmartContext,
    args: {
      patientId: string;
      incidentId: string;
      incidentType: IncidentType;
      severity: IncidentSeverity;
      injurySeverity?: IncidentInjurySeverity;
      notifyRole: IncidentNotifyRole;
      escalateAfterMinutes: number;
      idempotencyKey: string;
    },
  ): Promise<FhirResource> {
    const taskIdemKey = `${args.idempotencyKey}:notify`;
    const now = Date.now();
    const deadline = new Date(now + args.escalateAfterMinutes * 60_000).toISOString();
    // Minor-1（生命安全升級）：快捷 severity moderate/severe 或 法規 injurySeverity death/severe ⇒ urgent（取其高）。
    const urgentByQuick = args.severity === 'severe' || args.severity === 'moderate';
    const urgentByInjury = args.injurySeverity === 'death' || args.injurySeverity === 'severe';
    const priority = urgentByQuick || urgentByInjury ? 'urgent' : 'routine';

    const resource = {
      resourceType: 'Task',
      meta: { profile: [INCIDENT_TASK_PROFILE] },
      identifier: [{ system: INCIDENT_TASK_IDEMPOTENCY_SYSTEM, value: taskIdemKey }],
      status: 'requested',
      intent: 'order',
      priority,
      code: { coding: [{ system: INCIDENT_TASK_CODE_SYSTEM, code: INCIDENT_TASK_CODE }], text: '意外內部通知' },
      description: `意外通知（${args.incidentType}/${args.severity}）`,
      for: { reference: `Patient/${args.patientId}` },
      focus: { reference: `Observation/${args.incidentId}` },
      authoredOn: new Date(now).toISOString(),
      businessStatus: { text: INCIDENT_TASK_BUSINESS_AWAITING },
      performerType: [{ coding: [{ system: INCIDENT_NOTIFY_ROLE_SYSTEM, code: args.notifyRole }] }],
      restriction: { period: { end: deadline } },
    } as FhirResource;

    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${INCIDENT_TASK_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(taskIdemKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed } = await this.fhir.conditionalCreate(ctx.tenant, 'Task', prepared, ifNoneExist);
    const taskId = this.landedId(landed, 'incident-task');
    const readback = await this.fhir.read(ctx.tenant, 'Task', taskId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // Minor-1：除 for/focus 外，加驗 Task 專屬 code 與冪等 identifier（防誤認他型 Task）。
    const taskIdentifierOk = (authorized as { identifier?: Array<{ system?: unknown; value?: unknown }> }).identifier
      ?.some((i) => i.system === INCIDENT_TASK_IDEMPOTENCY_SYSTEM && i.value === taskIdemKey);
    if (
      authorized.resourceType !== 'Task'
      || (authorized as { for?: { reference?: unknown } }).for?.reference !== `Patient/${args.patientId}`
      || (authorized as { focus?: { reference?: unknown } }).focus?.reference !== `Observation/${args.incidentId}`
      || !this.isIncidentTask(authorized)
      || !taskIdentifierOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'incident task readback mismatch');
    }
    return authorized;
  }

  /**
   * 單位意外看板：列全租戶意外（跨住民）。唯讀。
   * 🔴 只允許 user/system 層（意外率為評鑑核心指標）；patient 層一律 403。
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
      if (!r || r.resourceType !== 'Observation' || !this.isIncident(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案意外紀錄（唯讀；嚴格只回本病人、專屬意外碼）。 */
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

    await this.assertPatient(ctx, patientId);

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
      if (!this.isIncident(r)) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  // ── ② 事件編排層：意外通知 Task 端點（路由前綴 /incidents/tasks/*，同一 controller）──

  /** 確認意外通知：businessStatus awaiting-ack→acknowledged、status requested→in-progress。重讀→租戶/病人把關→只改狀態→寫回→readback。 */
  @Post('tasks/:id/ack')
  async acknowledgeTask(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    this.requireScope(ctx, 'Task', 'u');

    const id = this.fhirId(idRaw, 'id');
    const existing = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorizedExisting = this.tenantAuthz.enforce(existing, ctx.tenant);
    if (authorizedExisting.resourceType !== 'Task' || authorizedExisting.id !== id || !this.isIncidentTask(authorizedExisting)) {
      throw new BadRequestException({ code: 'LTCS-INCIDENT-TASK-400-NOT-FOUND', message: '找不到意外通知 Task' });
    }
    const forRef = (authorizedExisting as { for?: { reference?: unknown } }).for?.reference;
    const patientId = typeof forRef === 'string' && forRef.startsWith('Patient/') ? forRef.slice('Patient/'.length) : '';
    if (patientId === '') throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'incident task missing patient subject');
    await this.assertPatient(ctx, patientId);

    const updated = {
      ...authorizedExisting,
      status: 'in-progress',
      businessStatus: { text: INCIDENT_TASK_BUSINESS_ACK },
      lastModified: new Date().toISOString(),
    } as FhirResource;
    await this.fhir.update(ctx.tenant, 'Task', id, updated);

    const readback = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    const businessText = (authorized as { businessStatus?: { text?: unknown } }).businessStatus?.text;
    if (
      authorized.resourceType !== 'Task'
      || (authorized as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`
      || businessText !== INCIDENT_TASK_BUSINESS_ACK
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'incident task ack readback mismatch');
    }
    res.status(200);
    return { resource: authorized };
  }

  /**
   * 單位意外通知看板：列全租戶意外 Task（跨住民），附 overdue 升級旗標。唯讀。
   * 🔴 只允許 user/system 層；patient 層一律 403。可選 overdue=true 只看逾時待確認。
   */
  @Get('tasks/board')
  async listTaskBoard(
    @Req() req: Request,
    @Query('overdue') overdueRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: Array<FhirResource & { overdue?: boolean }> }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Task', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    const onlyOverdue = overdueRaw === 'true' || overdueRaw === true;
    const now = Date.now();
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Task', { [sec.key]: sec.value, _sort: '-authored-on' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: Array<FhirResource & { overdue?: boolean }> = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task' || !this.isIncidentTask(r)) continue;
      const overdue = this.isOverdue(r, now);
      if (onlyOverdue && !overdue) continue;
      entries.push({ ...r, overdue });
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案意外通知 Task（唯讀；嚴格只回本病人）。 */
  @Get('tasks/active')
  async listTaskActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: Array<FhirResource & { overdue?: boolean }> }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    const patientId = this.patientId(patientIdRaw);

    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (patientId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }
    await this.assertPatient(ctx, patientId);

    const now = Date.now();
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 🔴 Major-1 修：FHIR R4 Task 無 `subject` 搜尋參數（病人軸＝Task.for）。沿用 tasks/board 的穩健模式：
    //    只用租戶 `_security` 查、再以 JS 層 `for.reference` 嚴格過濾本病人，真 HAPI／Fake 皆正確，徹底避開無效參數。
    const bundle = await this.fhir.search(ctx.tenant, 'Task', { [sec.key]: sec.value, _sort: '-authored-on' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: Array<FhirResource & { overdue?: boolean }> = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task' || !this.isIncidentTask(r)) continue;
      if ((r as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`) continue;
      entries.push({ ...r, overdue: this.isOverdue(r, now) });
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  /** 逾時可升級＝仍 awaiting-ack 且 restriction.period.end 已過。狀態機骨架，不觸發對外送出。 */
  private isOverdue(task: FhirResource, now: number): boolean {
    const businessText = (task as { businessStatus?: { text?: unknown } }).businessStatus?.text;
    if (businessText !== INCIDENT_TASK_BUSINESS_AWAITING) return false;
    const end = (task as { restriction?: { period?: { end?: unknown } } }).restriction?.period?.end;
    if (typeof end !== 'string') return false;
    const t = Date.parse(end);
    return Number.isFinite(t) && t < now;
  }

  private isIncidentTask(task: FhirResource): boolean {
    const codings = (task as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === INCIDENT_TASK_CODE_SYSTEM && c.code === INCIDENT_TASK_CODE);
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private isIncident(resource: FhirResource): boolean {
    const codings = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(codings) && codings.some((c) => c.system === INCIDENT_CODE_SYSTEM && c.code === INCIDENT_CODE);
  }

  private async assertPatient(ctx: SmartContext, patientId: string): Promise<void> {
    const patient = await this.fhir.read(ctx.tenant, 'Patient', patientId);
    const authorizedPatient = this.tenantAuthz.enforce(patient, ctx.tenant);
    if (authorizedPatient.resourceType !== 'Patient' || authorizedPatient.id !== patientId) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'patient readback mismatch');
    }
    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      this.tenantAuthz.enforcePatientScope(authorizedPatient, ctx.patient);
    }
  }

  private landedId(landed: FhirResource, label: string): string {
    const id = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, `${label} 寫入結果缺少可驗證的識別碼`);
    }
    return id;
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c' | 'u'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('incident requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId（未選住民）');
    return id;
  }

  private incidentType(value: unknown): IncidentType {
    if (typeof value !== 'string' || !INCIDENT_TYPES.includes(value as IncidentType)) {
      throw new BadRequestException('invalid incidentType（未選類型或類型白名單外）');
    }
    return value as IncidentType;
  }

  private severity(value: unknown): IncidentSeverity {
    if (typeof value !== 'string' || !INCIDENT_SEVERITIES.includes(value as IncidentSeverity)) {
      throw new BadRequestException('invalid severity（嚴重度白名單外）');
    }
    return value as IncidentSeverity;
  }

  private optionalLocation(value: unknown): IncidentLocation | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !INCIDENT_LOCATIONS.includes(value as IncidentLocation)) {
      throw new BadRequestException('invalid where（地點白名單外）');
    }
    return value as IncidentLocation;
  }

  private optionalBodySite(value: unknown): IncidentBodySite | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !INCIDENT_BODYSITES.includes(value as IncidentBodySite)) {
      throw new BadRequestException('invalid bodySite（部位白名單外）');
    }
    return value as IncidentBodySite;
  }

  private optionalCoord(xRaw: unknown, yRaw: unknown, bodySite: IncidentBodySite | null): string | null {
    const hasX = xRaw !== undefined && xRaw !== null && xRaw !== '';
    const hasY = yRaw !== undefined && yRaw !== null && yRaw !== '';
    if (!hasX && !hasY) return null;
    if (!hasX || !hasY) throw new BadRequestException('bodySiteX/Y 須成對');
    if (!bodySite) throw new BadRequestException('座標須搭配 bodySite');
    const x = this.unitFloat(xRaw, 'bodySiteX');
    const y = this.unitFloat(yRaw, 'bodySiteY');
    return `${x},${y}`;
  }

  private optionalGps(latRaw: unknown, lngRaw: unknown): string | null {
    const hasLat = latRaw !== undefined && latRaw !== null && latRaw !== '';
    const hasLng = lngRaw !== undefined && lngRaw !== null && lngRaw !== '';
    if (!hasLat && !hasLng) return null;
    if (!hasLat || !hasLng) throw new BadRequestException('gpsLat/gpsLng 須成對');
    const lat = this.boundedFloat(latRaw, -90, 90, 'gpsLat');
    const lng = this.boundedFloat(lngRaw, -180, 180, 'gpsLng');
    return `${lat},${lng}`;
  }

  private unitFloat(value: unknown, label: string): number {
    return this.boundedFloat(value, 0, 1, label);
  }

  private boundedFloat(value: unknown, min: number, max: number, label: string): number {
    const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`invalid ${label}`);
    return n;
  }

  private effectiveDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid effectiveDateTime');
    return value;
  }

  private notifyRole(value: unknown): IncidentNotifyRole {
    if (value === undefined || value === null || value === '') return 'nursing';
    if (typeof value !== 'string' || !INCIDENT_NOTIFY_ROLES.includes(value as IncidentNotifyRole)) {
      throw new BadRequestException('invalid notifyRole（nursing | supervisor）');
    }
    return value as IncidentNotifyRole;
  }

  private escalateMinutes(value: unknown): number {
    if (value === undefined || value === null || value === '') return INCIDENT_ESCALATE_DEFAULT_MINUTES;
    const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < INCIDENT_ESCALATE_MIN_MINUTES || n > INCIDENT_ESCALATE_MAX_MINUTES) {
      throw new BadRequestException('invalid escalateAfterMinutes（1..1440 整數）');
    }
    return n;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new BadRequestException(`invalid ${label}`);
    const t = value.trim();
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  // ── CR-17 法規事件單欄位解析 ──
  /**
   * 法規單模式：提供任一法規欄位即觸發；進模式後 事件類別、嚴重程度、評估人員、評估日期 四項必填（缺→400）。
   * 完全不提供＝純快捷快報，回 null（既有①②不回歸）。
   */
  private parseRegulatory(body: SubmitIncidentBody | undefined): RegulatoryFields | null {
    const present = (v: unknown) => v !== undefined && v !== null && v !== '';
    const anyReg = present(body?.accidentCategory) || present(body?.injurySeverity)
      || present(body?.assessorId) || present(body?.assessmentDate)
      || present(body?.followUp) || present(body?.followUpDate)
      || present(body?.rootCauseAnalysis) || present(body?.improvement)
      || present(body?.supervisorId);
    if (!anyReg) return null;
    return {
      accidentCategory: this.requiredAccidentCategory(body?.accidentCategory),
      injurySeverity: this.requiredInjurySeverity(body?.injurySeverity),
      assessorId: this.requiredId(body?.assessorId, 'assessorId（評估人員）'),
      assessmentDate: this.requiredDate(body?.assessmentDate, 'assessmentDate（評估日期）'),
      followUp: this.optionalText(body?.followUp, 'followUp', 2000),
      followUpDate: this.optionalDate(body?.followUpDate, 'followUpDate'),
      rootCauseAnalysis: this.optionalText(body?.rootCauseAnalysis, 'rootCauseAnalysis', 2000),
      improvement: this.optionalText(body?.improvement, 'improvement', 2000),
      supervisorId: this.optionalId(body?.supervisorId, 'supervisorId'),
    };
  }

  /** 法規骨架 extension（分析／追蹤／簽核）。自由文字經去識別管線處理。 */
  private buildRegulatoryExtensions(reg: RegulatoryFields): Array<Record<string, unknown>> {
    const ext: Array<Record<string, unknown>> = [
      { url: INCIDENT_EXT_ASSESSOR, valueReference: { reference: `Practitioner/${reg.assessorId}` } },
      { url: INCIDENT_EXT_ASSESSMENT_DATE, valueDate: reg.assessmentDate },
    ];
    if (reg.followUp) ext.push({ url: INCIDENT_EXT_FOLLOWUP, valueString: reg.followUp });
    if (reg.followUpDate) ext.push({ url: INCIDENT_EXT_FOLLOWUP_DATE, valueDate: reg.followUpDate });
    if (reg.rootCauseAnalysis) ext.push({ url: INCIDENT_EXT_ROOT_CAUSE, valueString: reg.rootCauseAnalysis });
    if (reg.improvement) ext.push({ url: INCIDENT_EXT_IMPROVEMENT, valueString: reg.improvement });
    if (reg.supervisorId) ext.push({ url: INCIDENT_EXT_SUPERVISOR, valueReference: { reference: `Practitioner/${reg.supervisorId}` } });
    return ext;
  }

  private requiredAccidentCategory(value: unknown): IncidentAccidentCategory {
    if (typeof value !== 'string' || !INCIDENT_ACCIDENT_CATEGORIES.includes(value as IncidentAccidentCategory)) {
      throw new BadRequestException('invalid accidentCategory（法規事件類別必填且須為白名單）');
    }
    return value as IncidentAccidentCategory;
  }

  private requiredInjurySeverity(value: unknown): IncidentInjurySeverity {
    if (typeof value !== 'string' || !INCIDENT_INJURY_SEVERITIES.includes(value as IncidentInjurySeverity)) {
      throw new BadRequestException('invalid injurySeverity（法規傷害嚴重程度必填且須為白名單）');
    }
    return value as IncidentInjurySeverity;
  }

  private requiredId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private requiredDate(value: unknown, label: string): string {
    const d = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new BadRequestException(`invalid ${label}（須 YYYY-MM-DD）`);
    return d;
  }

  private optionalDate(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    return this.requiredDate(value, label);
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  /** 讀出意外 Observation 的類型 component（INCIDENT_TYPE_SYSTEM 的 code）。 */
  private incidentTypeOf(resource: FhirResource): string | null {
    const comps = (resource as { component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }> }).component;
    for (const comp of comps ?? []) {
      for (const c of comp.code?.coding ?? []) {
        if (c.system === INCIDENT_TYPE_SYSTEM && typeof c.code === 'string') return c.code;
      }
    }
    return null;
  }

  /**
   * 🔴 冪等指紋：命中既有筆時，送入內容須與既有一致，否則同鍵不同內容衝突→409（對齊 wave1 全專案規則）。
   * 指紋涵蓋：快捷層(類型/嚴重度) ＋ 法規層(是否 reg 模式、事件類別、傷害嚴重程度、評估人員、評估日期)。
   * 法規自由文字(後續追蹤/原因分析/檢討改善)經去識別可能改寫，不納入指紋以免誤判；結構化關鍵欄位已足以擋更正遺失。
   */
  private assertIdempotentContentMatch(existing: FhirResource, incidentType: IncidentType, severity: IncidentSeverity, reg: RegulatoryFields | null): void {
    const conflict = () => {
      throw new ConflictException({
        code: 'LTCS-INCIDENT-409-IDEMPOTENCY-CONFLICT',
        message: '同一 Idempotency-Key 不得用於不同意外內容（類型/嚴重度/法規欄位）',
      });
    };
    const existingType = this.incidentTypeOf(existing);
    const existingSeverity = (existing as { valueString?: unknown }).valueString;
    if (existingType !== incidentType || existingSeverity !== severity) conflict();

    // 法規層指紋
    const existingCategory = this.componentCodeOf(existing, INCIDENT_ACCIDENT_CATEGORY_SYSTEM);
    const existingInjury = this.componentCodeOf(existing, INCIDENT_INJURY_SEVERITY_SYSTEM);
    const existingRegMode = existingCategory !== null; // reg 模式必帶事件類別 component
    const newRegMode = reg !== null;
    if (existingRegMode !== newRegMode) conflict(); // 快捷↔法規 互換＝不同內容
    if (newRegMode && reg) {
      const existingAssessor = this.extReferenceId(existing, INCIDENT_EXT_ASSESSOR, 'Practitioner/');
      const existingAssessmentDate = this.extValueDate(existing, INCIDENT_EXT_ASSESSMENT_DATE);
      if (
        existingCategory !== reg.accidentCategory
        || existingInjury !== reg.injurySeverity
        || existingAssessor !== reg.assessorId
        || existingAssessmentDate !== reg.assessmentDate
      ) conflict();
    }
  }

  /** 讀既有 Observation 指定 CodeSystem 的 component code。 */
  private componentCodeOf(resource: FhirResource, system: string): string | null {
    const comps = (resource as { component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }> }).component;
    for (const comp of comps ?? []) {
      for (const c of comp.code?.coding ?? []) {
        if (c.system === system && typeof c.code === 'string') return c.code;
      }
    }
    return null;
  }

  /** 讀既有 Observation 指定 extension 的 valueReference，剝除前綴回識別碼。 */
  private extReferenceId(resource: FhirResource, url: string, prefix: string): string | null {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueReference?: { reference?: unknown } }> }).extension;
    for (const e of exts ?? []) {
      if (e.url === url) {
        const ref = e.valueReference?.reference;
        if (typeof ref === 'string' && ref.startsWith(prefix)) return ref.slice(prefix.length);
      }
    }
    return null;
  }

  /** 讀既有 Observation 指定 extension 的 valueDate。 */
  private extValueDate(resource: FhirResource, url: string): string | null {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueDate?: unknown }> }).extension;
    for (const e of exts ?? []) {
      if (e.url === url && typeof e.valueDate === 'string') return e.valueDate;
    }
    return null;
  }

  private assertReadback(resource: FhirResource, patientId: string, incidentType: IncidentType, severity: IncidentSeverity, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      valueString?: unknown;
    };
    const identifierOk = row.identifier?.some((i) => i.system === INCIDENT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Observation'
      || row.status !== 'final'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || row.valueString !== severity
      || this.incidentTypeOf(resource) !== incidentType
      || !this.isIncident(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'incident readback mismatch');
    }
  }
}
