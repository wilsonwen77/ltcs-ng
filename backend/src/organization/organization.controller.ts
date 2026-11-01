import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  ORGANIZATION_IDEMPOTENCY_SYSTEM,
  ORGANIZATION_PROFILE,
  FACILITY_SERVICE_TYPES,
  FACILITY_SERVICE_TYPE_EXTENSION,
  FacilityServiceType,
  SubmitOrganizationBody,
} from './organization.contract';

/**
 * 機構 API（Organization）。建立代表本機構的 Organization 資料，供 PractitionerRole 綁定。
 * 租戶隔離（write-pipeline 蓋租戶標籤）、Idempotency-Key 重放保護、readback 核對。
 * 授權仍走每筆資源租戶標籤（不靠 Organization 階層）。
 */
@Controller('organizations')
@UseGuards(SmartAuthGuard)
export class OrganizationController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createOrganization(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitOrganizationBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Organization', 'r');
    this.requireScope(ctx, 'Organization', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const name = this.name(body?.name);
    const partOfId = this.optionalId(body?.partOfId, 'partOfId');
    const serviceTypes = this.serviceTypes(body?.serviceTypes);

    // partOf（若有）須為本租戶既有 Organization（防 dangling／跨租戶）。
    if (partOfId) {
      const parent = await this.fhir.read(ctx.tenant, 'Organization', partOfId);
      const authorizedParent = this.tenantAuthz.enforce(parent, ctx.tenant);
      if (authorizedParent.resourceType !== 'Organization' || authorizedParent.id !== partOfId) {
        throw new BadRequestException({ code: 'LTCS-ORG-400-PARENT-NOT-FOUND', message: '找不到上層機構（partOf）' });
      }
    }

    const resource = {
      resourceType: 'Organization',
      meta: { profile: [ORGANIZATION_PROFILE] },
      identifier: [{ system: ORGANIZATION_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      active: true,
      name,
      ...(partOfId ? { partOf: { reference: `Organization/${partOfId}` } } : {}),
      ...(serviceTypes ? {
        extension: serviceTypes.map((code) => ({ url: FACILITY_SERVICE_TYPE_EXTENSION, valueCode: code })),
      } : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${ORGANIZATION_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'Organization',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'organization 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'Organization', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    this.assertReadback(authorized, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列本租戶機構。唯讀：Organization.r。嚴格只回本租戶 Organization。 */
  @Get()
  async listOrganizations(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Organization', 'r');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'Organization', {
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Organization') continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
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
    if (key === '') throw new BadRequestException('organization requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private name(value: unknown): string {
    const n = typeof value === 'string' ? value.trim() : '';
    if (n === '' || n.length > 200) throw new BadRequestException('invalid name');
    return n;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private serviceTypes(value: unknown): FacilityServiceType[] | null {
    if (value === undefined || value === null || value === '') return null;
    if (!Array.isArray(value) || value.length === 0) throw new BadRequestException('serviceTypes must be a non-empty array');
    const base = value.map((item) => {
      if (typeof item !== 'string' || !(FACILITY_SERVICE_TYPES as readonly string[]).includes(item) || item === 'comprehensive') {
        throw new BadRequestException('invalid facility service type');
      }
      return item as FacilityServiceType;
    });
    if (new Set(base).size !== base.length) throw new BadRequestException('serviceTypes must not contain duplicates');
    return base.length >= 2 ? [...base, 'comprehensive'] : base;
  }

  private assertReadback(resource: FhirResource, idempotencyKey: string): void {
    const row = resource as FhirResource & { identifier?: Array<{ system?: unknown; value?: unknown }> };
    const identifierOk = row.identifier?.some(
      (item) => item.system === ORGANIZATION_IDEMPOTENCY_SYSTEM && item.value === idempotencyKey,
    );
    if (row.resourceType !== 'Organization' || !identifierOk) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'organization readback mismatch');
    }
  }
}
