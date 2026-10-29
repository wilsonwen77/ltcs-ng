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
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  HANDOVER_TASK_IDEMPOTENCY_SYSTEM,
  HANDOVER_TASK_PROFILE,
  SubmitTaskBody,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_UPDATE_STATUSES,
  TaskPriority,
  TaskStatus,
  TaskUpdateStatus,
  UpdateTaskStatusBody,
} from './handover-task.contract';

/**
 * 交班待辦 API（Task/LtcsHandoverTask）。建立待辦並推進狀態（完成/取消）。
 * 病人隔離（patient-compartment）＋租戶＋Idempotency-Key＋readback，狀態推進重讀再寫，比照 service-record。
 */
@Controller('handover-tasks')
@UseGuards(SmartAuthGuard)
export class HandoverTaskController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createTask(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitTaskBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    this.requireScope(ctx, 'Task', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const description = this.description(body?.description);
    const priority = this.priority(body?.priority);
    const performerId = this.optionalId(body?.performerId, 'performerId');

    await this.assertPatient(ctx, patientId);

    const resource = {
      resourceType: 'Task',
      meta: { profile: [HANDOVER_TASK_PROFILE] },
      identifier: [{ system: HANDOVER_TASK_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status: 'requested',
      intent: 'order',
      priority,
      description,
      for: { reference: `Patient/${patientId}` },
      authoredOn: new Date().toISOString(),
      ...(performerId ? { requester: { reference: `Practitioner/${performerId}` } } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${HANDOVER_TASK_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'Task', prepared, ifNoneExist);

    const landedId = this.landedId(landed);
    const readback = await this.fhir.read(ctx.tenant, 'Task', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, idempotencyKey, 'requested');
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 推進待辦狀態（in-progress | completed | cancelled）。重讀既有→租戶/病人把關→只改 status→寫回→readback。 */
  @Post(':id/status')
  async updateStatus(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Body() body: UpdateTaskStatusBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'Task', 'r');
    this.requireScope(ctx, 'Task', 'u');

    const id = this.fhirId(idRaw, 'id');
    const status = this.updateStatus_(body?.status);

    const existing = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorizedExisting = this.tenantAuthz.enforce(existing, ctx.tenant);
    if (authorizedExisting.resourceType !== 'Task' || authorizedExisting.id !== id) {
      throw new BadRequestException({ code: 'LTCS-TASK-400-NOT-FOUND', message: '找不到待辦' });
    }
    const forRef = (authorizedExisting as { for?: { reference?: unknown } }).for?.reference;
    const patientId = typeof forRef === 'string' && forRef.startsWith('Patient/') ? forRef.slice('Patient/'.length) : '';
    if (patientId === '') throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'task missing patient subject');
    await this.assertPatient(ctx, patientId);

    // 只改 status（保留既有租戶標籤與其餘欄位；不重跑去敏，description 建立時已處理）。
    const updated = { ...authorizedExisting, status, lastModified: new Date().toISOString() } as FhirResource;
    await this.fhir.update(ctx.tenant, 'Task', id, updated);

    const readback = await this.fhir.read(ctx.tenant, 'Task', id);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    if (authorized.resourceType !== 'Task' || (authorized as { status?: unknown }).status !== status
      || (authorized as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'task status readback mismatch');
    }
    res.status(200);
    return { resource: authorized };
  }

  /**
   * 單位待辦看板：列全租戶待辦（跨住民），可選 status 過濾（如只看未完成 requested）。唯讀。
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
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unit board is not available to patient-scope');
    }
    const status = this.optionalStatus(statusRaw);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Task', {
      [sec.key]: sec.value,
      _sort: '-authored-on',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task') continue;
      if (status && (r as { status?: unknown }).status !== status) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 列個案待辦（唯讀；嚴格只回本病人）。 */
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
    const bundle = await this.fhir.search(ctx.tenant, 'Task', {
      subject: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-authored-on',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Task') continue;
      if ((r as { for?: { reference?: unknown } }).for?.reference !== `Patient/${patientId}`) continue;
      entries.push(r);
    }
    res.status(200);
    return { patientId, total: entries.length, entries };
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
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'task 寫入結果缺少可驗證的識別碼');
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
    if (key === '') throw new BadRequestException('task requires non-empty Idempotency-Key header');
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
    if (d === '') throw new BadRequestException('task 需填待辦內容（description）');
    if (d.length > 2000) throw new BadRequestException('description too long');
    return d;
  }

  private priority(value: unknown): TaskPriority {
    if (value === undefined || value === null || value === '') return 'routine';
    if (typeof value !== 'string' || !TASK_PRIORITIES.includes(value as TaskPriority)) {
      throw new BadRequestException('invalid priority (routine | urgent)');
    }
    return value as TaskPriority;
  }

  private optionalStatus(value: unknown): TaskStatus | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !TASK_STATUSES.includes(value as TaskStatus)) {
      throw new BadRequestException('invalid status filter');
    }
    return value as TaskStatus;
  }

  private updateStatus_(value: unknown): TaskUpdateStatus {
    if (typeof value !== 'string' || !TASK_UPDATE_STATUSES.includes(value as TaskUpdateStatus)) {
      throw new BadRequestException('invalid status (in-progress | completed | cancelled)');
    }
    return value as TaskUpdateStatus;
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
    const identifierOk = row.identifier?.some((i) => i.system === HANDOVER_TASK_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    if (
      row.resourceType !== 'Task'
      || row.status !== status
      || row.for?.reference !== `Patient/${patientId}`
      || !identifierOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'task readback mismatch');
    }
  }
}
