import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  LTC_PERSONNEL_CATEGORIES,
  LTC_PERSONNEL_CATEGORY_SYSTEM,
  LTC_PERSONNEL_EXTENSIONS,
  EMPLOYMENT_RELATIONS,
  EmploymentRelation,
  LtcPersonnelCategory,
  PERSONNEL_LIFECYCLE_EVENTS,
  PersonnelLifecycleBody,
  PersonnelLifecycleEvent,
  PERSONNEL_IDEMPOTENCY_SYSTEM,
  PRACTITIONER_PROFILE,
  SubmitPersonnelBody,
} from './personnel.contract';

/**
 * 機構人員 API（Practitioner）。建立機構內部員工，長照人員類別硬擋（白名單外 400）；
 * 租戶隔離（write-pipeline 蓋租戶＋員工姓名去敏）、Idempotency-Key 重放保護、readback 核對。
 */
@Controller('personnel')
@UseGuards(SmartAuthGuard)
export class PersonnelController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createPersonnel(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitPersonnelBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Practitioner', 'r');
    this.requireScope(ctx, 'Practitioner', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const name = this.name(body?.name);
    const category = this.category(body?.category);
    const licenseNo = this.optionalLicense(body?.licenseNo);
    const certificationNo = this.optionalLicense(body?.certificationNo);
    const employmentRelation = this.employmentRelation(body?.employmentRelation, category);
    const certification = this.certificationWindow(body?.certifiedFrom, body?.certifiedTo);
    const continuingEducationPoints = this.continuingEducationPoints(body?.continuingEducationPoints);
    const registeredOrganizationId = this.optionalId(body?.registeredOrganizationId, 'registeredOrganizationId');
    if (registeredOrganizationId) {
      const organization = this.tenantAuthz.enforce(
        await this.fhir.read(ctx.tenant, 'Organization', registeredOrganizationId),
        ctx.tenant,
      );
      if (organization.resourceType !== 'Organization' || organization.id !== registeredOrganizationId) {
        throw new BadRequestException({ code: 'LTCS-PERSONNEL-400-ORGANIZATION-NOT-FOUND', message: '找不到登錄機構' });
      }
    }
    const qualificationIdentifier = certificationNo ?? licenseNo;

    const resource = {
      resourceType: 'Practitioner',
      meta: { profile: [PRACTITIONER_PROFILE] },
      identifier: [{ system: PERSONNEL_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      name: [{ text: name }],
      qualification: [{
        code: { coding: [{ system: LTC_PERSONNEL_CATEGORY_SYSTEM, code: category }] },
        ...(qualificationIdentifier ? { identifier: [{ value: qualificationIdentifier }] } : {}),
      }],
      extension: [
        { url: LTC_PERSONNEL_EXTENSIONS.employmentRelation, valueCode: employmentRelation },
        ...(certification ? [
          { url: LTC_PERSONNEL_EXTENSIONS.certificationValidFrom, valueDate: certification.from },
          { url: LTC_PERSONNEL_EXTENSIONS.certificationValidTo, valueDate: certification.to },
          { url: LTC_PERSONNEL_EXTENSIONS.renewalWindowStart, valueDate: certification.renewalWindowStart },
        ] : []),
        ...(continuingEducationPoints === null ? [] : [{
          url: LTC_PERSONNEL_EXTENSIONS.continuingEducationPoints,
          valueInteger: continuingEducationPoints,
        }]),
        ...(registeredOrganizationId ? [{
          url: LTC_PERSONNEL_EXTENSIONS.registeredOrganization,
          valueReference: { reference: `Organization/${registeredOrganizationId}` },
        }] : []),
      ],
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${PERSONNEL_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'Practitioner',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'personnel 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Practitioner', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    this.assertReadback(authorized, category, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * v2.4：離職／死亡須在事件日起 30 日內登錄。只更新本租戶既有 Practitioner，
   * 並以 active=false＋生命週期 extensions 留痕；不刪除歷史資料。
   */
  @Post(':id/lifecycle')
  async updateLifecycle(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Body() body: PersonnelLifecycleBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Practitioner', 'r');
    this.requireScope(ctx, 'Practitioner', 'u');
    const id = this.resourceId(idRaw);
    const event = this.lifecycleEvent(body?.event);
    const eventDate = this.lifecycleEventDate(body?.eventDate);
    const current = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Practitioner', id), ctx.tenant);
    if (current.resourceType !== 'Practitioner') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'personnel lifecycle target mismatch');
    }
    const existing = Array.isArray((current as { extension?: unknown }).extension)
      ? (current as unknown as { extension: Array<Record<string, unknown>> }).extension
      : [];
    const extension = existing.filter((item) =>
      item.url !== LTC_PERSONNEL_EXTENSIONS.lifecycleEvent
      && item.url !== LTC_PERSONNEL_EXTENSIONS.lifecycleEventDate,
    );
    const updated = this.writePipeline.prepare(ctx, {
      ...current,
      active: false,
      extension: [
        ...extension,
        { url: LTC_PERSONNEL_EXTENSIONS.lifecycleEvent, valueCode: event },
        { url: LTC_PERSONNEL_EXTENSIONS.lifecycleEventDate, valueDate: eventDate },
      ],
    } as FhirResource);
    const landed = await this.fhir.update(ctx.tenant, 'Practitioner', id, updated);
    const readback = this.tenantAuthz.enforce(await this.fhir.read(ctx.tenant, 'Practitioner', id), ctx.tenant);
    const row = readback as { resourceType?: unknown; active?: unknown; extension?: Array<Record<string, unknown>> };
    if (row.resourceType !== 'Practitioner' || row.active !== false || !row.extension?.some((x) =>
      x.url === LTC_PERSONNEL_EXTENSIONS.lifecycleEvent && x.valueCode === event)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'personnel lifecycle readback mismatch');
    }
    res.status(200);
    return { resource: readback, updated: landed.id === id };
  }

  /** 列本租戶人員（可選類別過濾）。唯讀：Practitioner.r。嚴格只回本租戶 Practitioner。 */
  @Get()
  async listPersonnel(
    @Req() req: Request,
    @Query('category') categoryRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Practitioner', 'r');
    const category = categoryRaw === undefined || categoryRaw === '' ? null : this.category(categoryRaw);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Practitioner', {
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Practitioner') continue;
      if (category && !this.hasCategory(r, category)) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  private hasCategory(resource: FhirResource, category: LtcPersonnelCategory): boolean {
    const quals = (resource as { qualification?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }> }).qualification;
    return Array.isArray(quals) && quals.some((q) =>
      q.code?.coding?.some((c) => c.system === LTC_PERSONNEL_CATEGORY_SYSTEM && c.code === category));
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
    if (key === '') throw new BadRequestException('personnel requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private name(value: unknown): string {
    const n = typeof value === 'string' ? value.trim() : '';
    if (n === '' || n.length > 200) throw new BadRequestException('invalid name');
    return n;
  }

  private category(value: unknown): LtcPersonnelCategory {
    if (typeof value !== 'string' || !LTC_PERSONNEL_CATEGORIES.includes(value as LtcPersonnelCategory)) {
      throw new BadRequestException('invalid category (長照人員類別白名單外)');
    }
    return value as LtcPersonnelCategory;
  }

  private lifecycleEvent(value: unknown): PersonnelLifecycleEvent {
    if (typeof value !== 'string' || !PERSONNEL_LIFECYCLE_EVENTS.includes(value as PersonnelLifecycleEvent)) {
      throw new BadRequestException('invalid personnel lifecycle event');
    }
    return value as PersonnelLifecycleEvent;
  }

  private lifecycleEventDate(value: unknown): string {
    const date = this.isoDate(value, 'eventDate');
    const eventMs = Date.parse(`${date}T00:00:00Z`);
    const today = new Date();
    const todayMs = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    const ageDays = Math.floor((todayMs - eventMs) / 86_400_000);
    if (ageDays < 0 || ageDays > 30) {
      throw new BadRequestException('personnel lifecycle event must be reported within 30 days');
    }
    return date;
  }

  private resourceId(value: unknown): string {
    if (typeof value !== 'string' || !/^[A-Za-z0-9\-.]{1,64}$/.test(value) || value === '.' || value === '..') {
      throw new BadRequestException('invalid personnel id');
    }
    return value;
  }

  private employmentRelation(value: unknown, category: LtcPersonnelCategory): EmploymentRelation {
    const defaultRelation: EmploymentRelation =
      category === 'care-service' || category === 'home-service-supervisor' || category === 'professional-service'
        ? 'internal'
        : 'external-reference';
    if (value === undefined || value === null || value === '') return defaultRelation;
    if (typeof value !== 'string' || !EMPLOYMENT_RELATIONS.includes(value as EmploymentRelation)) {
      throw new BadRequestException('invalid employmentRelation');
    }
    return value as EmploymentRelation;
  }

  private certificationWindow(fromRaw: unknown, toRaw: unknown): { from: string; to: string; renewalWindowStart: string } | null {
    if (fromRaw === undefined && toRaw === undefined) return null;
    const from = this.isoDate(fromRaw, 'certifiedFrom');
    const to = this.isoDate(toRaw, 'certifiedTo');
    const fromDate = new Date(`${from}T00:00:00Z`);
    const maxDate = new Date(Date.UTC(fromDate.getUTCFullYear() + 6, fromDate.getUTCMonth(), fromDate.getUTCDate()));
    const toDate = new Date(`${to}T00:00:00Z`);
    if (toDate.getTime() > maxDate.getTime()) throw new BadRequestException('certification validity cannot exceed six years');
    const renewal = new Date(`${to}T00:00:00Z`);
    renewal.setUTCMonth(renewal.getUTCMonth() - 6);
    return { from, to, renewalWindowStart: renewal.toISOString().slice(0, 10) };
  }

  private isoDate(value: unknown, label: string): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(`invalid ${label}`);
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`invalid ${label}`);
    }
    return value;
  }

  private continuingEducationPoints(value: unknown): number | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException('invalid continuingEducationPoints');
    }
    return value;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^[A-Za-z0-9\-.]{1,64}$/.test(value) || value === '.' || value === '..') {
      throw new BadRequestException(`invalid ${label}`);
    }
    return value;
  }

  private optionalLicense(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw new BadRequestException('invalid licenseNo');
    const v = value.trim();
    if (v === '') return null;
    if (!/^[A-Za-z0-9._\-/]{1,64}$/.test(v)) throw new BadRequestException('invalid licenseNo');
    return v;
  }

  private assertReadback(resource: FhirResource, category: LtcPersonnelCategory, idempotencyKey: string): void {
    const row = resource as FhirResource & {
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some(
      (item) => item.system === PERSONNEL_IDEMPOTENCY_SYSTEM && item.value === idempotencyKey,
    );
    if (row.resourceType !== 'Practitioner' || !identifierOk || !this.hasCategory(resource, category)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'personnel readback mismatch');
    }
  }
}
