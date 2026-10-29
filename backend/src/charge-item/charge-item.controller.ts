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
  CHARGE_ITEM_IDEMPOTENCY_SYSTEM,
  CHARGE_ITEM_PROFILE,
  CHARGE_ITEM_STATUSES,
  ChargeItemStatus,
  LTC_BENEFIT_CODE_SYSTEM,
  SubmitChargeItemBody,
} from './charge-item.contract';

/**
 * 可申報服務項目 API（ChargeItem/LtcsChargeItem）。**L 級金流**，本輪僅「記草稿項目」。
 * 🔴 不計金額、不彙總 Claim、不對外申報（紅線）。病人隔離＋租戶＋給付碼格式驗證＋Idempotency＋readback。
 */
@Controller('charge-items')
@UseGuards(SmartAuthGuard)
export class ChargeItemController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createChargeItem(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitChargeItemBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'ChargeItem', 'r');
    this.requireScope(ctx, 'ChargeItem', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const patientId = this.patientId(body?.patientId);
    const benefitCode = this.benefitCode(body?.benefitCode);
    const description = this.description(body?.description);
    const quantity = this.quantity(body?.quantity);
    const status = this.status(body?.status);
    const occurrenceDateTime = this.occurrenceDateTime(body?.occurrenceDateTime);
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
      resourceType: 'ChargeItem',
      meta: { profile: [CHARGE_ITEM_PROFILE] },
      identifier: [{ system: CHARGE_ITEM_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      status,
      code: { coding: [{ system: LTC_BENEFIT_CODE_SYSTEM, code: benefitCode }], text: description },
      subject: { reference: `Patient/${patientId}` },
      occurrenceDateTime,
      quantity: { value: quantity },
      // 🔴 刻意不設 priceOverride/金額：官方費率與部分負擔須 Wilson 規則，另輪。
      ...(note ? { note: [{ text: note }] } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${CHARGE_ITEM_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(ctx.tenant, 'ChargeItem', prepared, ifNoneExist);

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'charge item 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'ChargeItem', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorized, ctx.patient);
    this.assertReadback(authorized, patientId, benefitCode, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列個案可申報項目草稿（唯讀；嚴格只回本病人）。🔴 不含金額彙總、不觸發對外申報。 */
  @Get('active')
  async listActive(
    @Req() req: Request,
    @Query('patientId') patientIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ patientId: string; total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Patient', 'r');
    this.requireScope(ctx, 'ChargeItem', 'r');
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
    const bundle = await this.fhir.search(ctx.tenant, 'ChargeItem', {
      subject: `Patient/${patientId}`,
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    if (hasPatientScope(ctx.scopes) && ctx.patient) this.tenantAuthz.enforcePatientScope(authorizedBundle, ctx.patient);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'ChargeItem') continue;
      if ((r as { subject?: { reference?: unknown } }).subject?.reference !== `Patient/${patientId}`) continue;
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
    if (key === '') throw new BadRequestException('charge item requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private patientId(value: unknown): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException('invalid patientId');
    return id;
  }

  /** 🔴 給付碼只驗格式（英數 1–16），不比對內建碼表（官方碼不捏造）。 */
  private benefitCode(value: unknown): string {
    const c = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9]{1,16}$/.test(c)) throw new BadRequestException('invalid benefitCode (需英數 1–16；官方碼由碼表提供)');
    return c;
  }

  private description(value: unknown): string {
    const d = typeof value === 'string' ? value.trim() : '';
    if (d === '') throw new BadRequestException('charge item 需填服務內容（description）');
    if (d.length > 200) throw new BadRequestException('description too long');
    return d;
  }

  private quantity(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 999) {
      throw new BadRequestException('invalid quantity (正整數 1–999)');
    }
    return value;
  }

  private status(value: unknown): ChargeItemStatus {
    if (value === undefined || value === null || value === '') return 'billable';
    if (typeof value !== 'string' || !CHARGE_ITEM_STATUSES.includes(value as ChargeItemStatus)) {
      throw new BadRequestException('invalid status (planned | billable)');
    }
    return value as ChargeItemStatus;
  }

  private occurrenceDateTime(value: unknown): string {
    if (value === undefined || value === null || value === '') return new Date().toISOString();
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadRequestException('invalid occurrenceDateTime');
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

  private assertReadback(resource: FhirResource, patientId: string, benefitCode: string, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      subject?: { reference?: unknown };
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
    };
    const identifierOk = row.identifier?.some((i) => i.system === CHARGE_ITEM_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey);
    const codeOk = row.code?.coding?.some((c) => c.system === LTC_BENEFIT_CODE_SYSTEM && c.code === benefitCode);
    if (
      row.resourceType !== 'ChargeItem'
      || row.subject?.reference !== `Patient/${patientId}`
      || !identifierOk
      || !codeOk
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'charge item readback mismatch');
    }
  }
}
