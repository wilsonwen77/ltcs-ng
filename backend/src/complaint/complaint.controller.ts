import {
  BadRequestException,
  Body,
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
import {
  assertIdempotentContentMatch,
  contentFingerprint,
  fingerprintIdentifier,
} from '../common/idempotency-fingerprint';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  COMPLAINT_CODE,
  COMPLAINT_CODE_SYSTEM,
  COMPLAINT_IDEMPOTENCY_SYSTEM,
  COMPLAINT_PROFILE,
  COMPLAINT_STATUSES,
  COMPLAINT_TRANSITIONS,
  COMPLAINT_UPDATE_STATUSES,
  ComplaintStatus,
  ComplaintUpdateStatus,
  SubmitComplaintBody,
  UpdateComplaintStatusBody,
} from './complaint.contract';

/**
 * 申訴 API（Task/LtcsComplaint）。受理申訴→推進處理狀態（可附回覆）→看板/個案列表。
 * 病人隔離（patient-compartment）＋租戶＋內容指紋冪等＋readback；狀態推進重讀再寫、enforce 合法轉移。
 */
@Controller('complaints')
@UseGuards(SmartAuthGuard)
export class ComplaintController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createComplaint(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitComplaintBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    this.requireScope(ctx, 'Task', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const description = this.description(body?.description);
    const performerId = this.optionalId(body?.performerId, 'performerId');

    await this.assertPatient(ctx, patientId);

    // 內容指紋涵蓋【所有】業務欄位（同鍵不同內容→409）。含 performerId（Codex M2：漏欄會讓換受理人員被靜默忽略）。
    const fingerprint = contentFingerprint({ patientId, description, performerId });

    const resource = {
      resourceType: 'Task',
      meta: { profile: [COMPLAINT_PROFILE] },
      identifier: [
        { system: COMPLAINT_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        fingerprintIdentifier(fingerprint),
      ],
      status: 'received',
      intent: 'order',
      code: { coding: [{ system: COMPLAINT_CODE_SYSTEM, code: COMPLAINT_CODE }] },
      description,
      for: { reference: `Patient/${patientId}` },
      authoredOn: new Date().toISOString(),
      ...(performerId ? { requester: { reference: `Practitioner/${performerId}` } } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${COMPLAINT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Task', prepared, ifNoneExist);

    const landedId = this.landedId(landed);
    const readback = await this.fhir.read(ctx.tenant, 'Task', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    // 同鍵不同內容→409（命中既有筆時比對內容指紋）。
    if (!created) assertIdempotentContentMatch(authorized, fingerprint, 'LTCS-COMPLAINT-409-IDEMPOTENCY-CONFLICT', 'LTCS-COMPLAINT-409-IDEMPOTENCY-NO-FINGERPRINT');
    this.assertReadback(authorized, patientId, idempotencyKey, 'received');
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 推進申訴狀態（in-progress | completed | cancelled），enforce 合法轉移；可附回覆 resolution。 */
  @Post(':id/status')
  async updateStatus(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Body() body: UpdateComplaintStatusBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    this.requireScope(ctx, 'Task', 'u');

    const id = this.fhirId(idRaw, 'id');
    const target = this.updateStatus_(body?.status);
    const resolution = this.optionalResolution(body?.resolution);

    const existing = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorizedExisting = this.tenantAuthz.enforce(existing, ctx.tenant);
    if (authorizedExisting.resourceType !== 'Task' || authorizedExisting.id !== id
      || !this.hasComplaintCode(authorizedExisting)) {
      throw new BadRequestException({ code: 'LTCS-COMPLAINT-400-NOT-FOUND', message: '找不到申訴' });
    }
    // enforce 合法狀態轉移：from 現狀 → 目標必須在 COMPLAINT_TRANSITIONS。
    const from = this.currentStatus(authorizedExisting);
    if (!COMPLAINT_TRANSITIONS[from].includes(target)) {
      throw new BadRequestException({ code: 'LTCS-COMPLAINT-400-INVALID-TRANSITION', message: `非法狀態轉移：${from} → ${target}` });
    }

    const forRef = (authorizedExisting as { for?: { reference?: unknown } }).for?.reference;
    const patientId = typeof forRef === 'string' && forRef.startsWith('Patient/') ? forRef.slice('Patient/'.length) : '';
    if (patientId === '') throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'complaint missing patient subject');
    await this.assertPatient(ctx, patientId);

    // 改 status（＋選填回覆 note）。附回覆時整筆經 write-pipeline 去識別（note 為新自由文字）。
    let updated = { ...authorizedExisting, status: target, lastModified: new Date().toISOString() } as FhirResource;
    if (resolution !== null) {
      const existingNotes = Array.isArray((authorizedExisting as { note?: unknown }).note)
        ? ((authorizedExisting as { note?: Array<unknown> }).note as Array<unknown>) : [];
      updated = {
        ...updated,
        note: [...existingNotes, { text: resolution, time: new Date().toISOString() }],
      } as FhirResource;
      updated = this.writePipeline.prepare(ctx, updated);
    }
    await this.fhir.update(ctx.tenant, 'Task', id, updated);

    const readback = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    if (authorized.resourceType !== 'Task' || (authorized as { status?: unknown }).status !== target
      || (authorized as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`
      || !this.hasComplaintCode(authorized)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'complaint status readback mismatch');
    }
    res.status(200);
    return { resource: authorized };
  }

  /**
   * 單位申訴看板：列全租戶申訴（跨住民），可選 status 過濾。唯讀。
   * 🔴 只允許 user/system 層；patient 層一律 403（不得跨病人）。
   */
  @Get('board')
  async listBoard(
    @Req() req: Request,
    @Query('status') statusRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Task', 'r');
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'complaint board is not available to patient-scope');
    }
    const status = this.optionalStatus(statusRaw);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Task', { [sec.key]: sec.value, _sort: '-authored-on' });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task' || !this.hasComplaintCode(r)) continue;
      if (status && (r as { status?: unknown }).status !== status) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案申訴（唯讀；嚴格只回本病人）。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    const patientId = this.patientId(patientIdRaw);

    if (hasPatientScope(ctx.scopes)) {
      if (!ctx.patient) throw new AuthzForbiddenException(AuthzCode.MISSING_PATIENT_CONTEXT, 'patient-level needs patient');
      if (patientId !== ctx.patient) throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'patient-scope may only list its own launch patient');
    }

    await this.assertPatient(ctx, patientId);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // FHIR Task 的病人搜尋參數為 `patient`（＝Task.for），Task 無 `subject`（Codex M3）；仍保留下方逐筆 for=== 防禦縱深。
    const bundle = await this.fhir.search(ctx.tenant, 'Task', {
      patient: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-authored-on',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task' || !this.hasComplaintCode(r)) continue;
      if ((r as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
  }

  private hasComplaintCode(resource: FhirResource): boolean {
    const coding = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    return Array.isArray(coding) && coding.some((c) => c.system === COMPLAINT_CODE_SYSTEM && c.code === COMPLAINT_CODE);
  }

  private currentStatus(resource: FhirResource): ComplaintStatus {
    const s = (resource as { status?: unknown }).status;
    if (typeof s !== 'string' || !COMPLAINT_STATUSES.includes(s as ComplaintStatus)) {
      throw new BadRequestException({ code: 'LTCS-COMPLAINT-400-BAD-STATE', message: '申訴現狀無效' });
    }
    return s as ComplaintStatus;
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

  private landedId(landed: FhirResource): string {
    const id = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'complaint 寫入結果缺少可驗證的識別碼');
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
    if (key === '') throw new BadRequestException('complaint requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private description(value: unknown): string {
    const d = typeof value === 'string' ? value.trim() : '';
    if (d === '') throw new BadRequestException('complaint 需填申訴內容（description）');
    if (d.length > 4000) throw new BadRequestException('description too long');
    return d;
  }

  private optionalResolution(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    const r = typeof value === 'string' ? value.trim() : '';
    if (r === '') return null;
    if (r.length > 4000) throw new BadRequestException('resolution too long');
    return r;
  }

  private optionalStatus(value: unknown): ComplaintStatus | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !COMPLAINT_STATUSES.includes(value as ComplaintStatus)) {
      throw new BadRequestException('invalid status filter');
    }
    return value as ComplaintStatus;
  }

  private updateStatus_(value: unknown): ComplaintUpdateStatus {
    if (typeof value !== 'string' || !COMPLAINT_UPDATE_STATUSES.includes(value as ComplaintUpdateStatus)) {
      throw new BadRequestException('invalid status (in-progress | completed | cancelled)');
    }
    return value as ComplaintUpdateStatus;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private assertReadback(resource: FhirResource, patientId: string, idempotencyKey: string, status: string): void {
    const row = resource as FhirResource & {
      status?: unknown;
      for?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some((i) => i.system === COMPLAINT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Task'
      || row.status !== status
      || row.for?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !this.hasComplaintCode(resource)
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'complaint readback mismatch');
    }
  }
}
