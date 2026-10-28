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
  LtcPersonnelCategory,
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

    const resource = {
      resourceType: 'Practitioner',
      meta: { profile: [PRACTITIONER_PROFILE] },
      identifier: [{ system: PERSONNEL_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      name: [{ text: name }],
      qualification: [{
        code: { coding: [{ system: LTC_PERSONNEL_CATEGORY_SYSTEM, code: category }] },
        ...(licenseNo ? { identifier: [{ value: licenseNo }] } : {}),
      }],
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

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c'): void {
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
