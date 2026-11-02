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
import { scopesAllow } from '../auth/scope';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import {
  LTC_PERSONNEL_CATEGORIES,
  LTC_PERSONNEL_CATEGORY_SYSTEM,
  LtcPersonnelCategory,
  PRACTITIONER_ROLE_IDEMPOTENCY_SYSTEM,
  PRACTITIONER_ROLE_PROFILE,
  SUPERVISOR_EXTENSION_URL,
  SubmitPractitionerRoleBody,
} from './practitioner-role.contract';

/**
 * 人員角色／督導關係 API（PractitionerRole）。把人員綁為某機構內的角色並記督導。
 * 伺服器驗證 practitioner／organization／supervisorRole 皆為本租戶既有（防 dangling／跨租戶），
 * 且不得督導自己；租戶隔離、Idempotency-Key 重放保護、readback 核對。
 */
@Controller('practitioner-roles')
@UseGuards(SmartAuthGuard)
export class PractitionerRoleController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createRole(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitPractitionerRoleBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'Practitioner', 'r');
    this.requireScope(ctx, 'Organization', 'r');
    this.requireScope(ctx, 'PractitionerRole', 'r');
    this.requireScope(ctx, 'PractitionerRole', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const practitionerId = this.fhirId(body?.practitionerId, 'practitionerId');
    const organizationId = this.fhirId(body?.organizationId, 'organizationId');
    const category = this.category(body?.category);
    const supervisorRoleId = this.optionalId(body?.supervisorRoleId, 'supervisorRoleId');
    const active = this.active(body?.active);

    // 人員須為本租戶既有 Practitioner。
    const practitioner = await this.assertExists(
      'Practitioner', practitionerId, 'LTCS-PR-400-PRACTITIONER-NOT-FOUND', '找不到人員（practitioner）', ctx,
    );
    if (practitioner.active === false) {
      throw new BadRequestException({
        code: 'LTCS-PR-400-PRACTITIONER-INACTIVE',
        message: '停用人員不可建立新角色',
      });
    }
    // 所屬機構須為本租戶既有 Organization。
    await this.assertExists('Organization', organizationId, 'LTCS-PR-400-ORG-NOT-FOUND', '找不到所屬機構（organization）', ctx);
    // 督導（若有）須為本租戶既有 PractitionerRole，且其人員不得＝本人（不得督導自己）。
    if (supervisorRoleId) {
      const supRole = await this.assertExists(
        'PractitionerRole', supervisorRoleId, 'LTCS-PR-400-SUPERVISOR-NOT-FOUND', '找不到督導角色（supervisor）', ctx,
      );
      const supPractitioner = (supRole as { practitioner?: { reference?: unknown } }).practitioner?.reference;
      if (supPractitioner === `Practitioner/${practitionerId}`) {
        throw new BadRequestException({ code: 'LTCS-PR-400-SELF-SUPERVISION', message: '不得督導自己' });
      }
      const supOrganization = (supRole as { organization?: { reference?: unknown } }).organization?.reference;
      if (supOrganization !== `Organization/${organizationId}`) {
        throw new BadRequestException({
          code: 'LTCS-PR-400-SUPERVISOR-ORG-MISMATCH',
          message: '督導角色必須隸屬同一機構',
        });
      }
    }

    const resource = {
      resourceType: 'PractitionerRole',
      meta: { profile: [PRACTITIONER_ROLE_PROFILE] },
      identifier: [{ system: PRACTITIONER_ROLE_IDEMPOTENCY_SYSTEM, value: idempotencyKey }],
      active,
      practitioner: { reference: `Practitioner/${practitionerId}` },
      organization: { reference: `Organization/${organizationId}` },
      code: [{ coding: [{ system: LTC_PERSONNEL_CATEGORY_SYSTEM, code: category }] }],
      period: { start: new Date().toISOString() },
      ...(supervisorRoleId
        ? { extension: [{ url: SUPERVISOR_EXTENSION_URL, valueReference: { reference: `PractitionerRole/${supervisorRoleId}` } }] }
        : {}),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${PRACTITIONER_ROLE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'PractitionerRole',
      prepared,
      ifNoneExist,
    );

    const landedId = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(landedId) || landedId === '.' || landedId === '..') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'practitioner-role 寫入結果缺少可驗證的識別碼');
    }

    const readback = await this.fhir.read(ctx.tenant, 'PractitionerRole', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    this.assertReadback(authorized, practitionerId, organizationId, category, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 列本租戶人員角色（可選 practitionerId／organizationId／supervisorRoleId 過濾）。唯讀：PractitionerRole.r。 */
  @Get()
  async listRoles(
    @Req() req: Request,
    @Query('practitionerId') practitionerIdRaw: unknown,
    @Query('organizationId') organizationIdRaw: unknown,
    @Query('supervisorRoleId') supervisorRoleIdRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.requireScope(ctx, 'PractitionerRole', 'r');
    const practitionerId = this.optionalId(practitionerIdRaw, 'practitionerId');
    const organizationId = this.optionalId(organizationIdRaw, 'organizationId');
    const supervisorRoleId = this.optionalId(supervisorRoleIdRaw, 'supervisorRoleId');

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const bundle = await this.fhir.search(ctx.tenant, 'PractitionerRole', {
      [sec.key]: sec.value,
      _sort: '-_lastUpdated',
    });
    const authorizedBundle = this.tenantAuthz.enforce(bundle, ctx.tenant);
    const entries: FhirResource[] = [];
    for (const entry of this.entriesOf(authorizedBundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'PractitionerRole') continue;
      if (practitionerId && this.refOf(r, 'practitioner') !== `Practitioner/${practitionerId}`) continue;
      if (organizationId && this.refOf(r, 'organization') !== `Organization/${organizationId}`) continue;
      if (supervisorRoleId && this.supervisorRef(r) !== `PractitionerRole/${supervisorRoleId}`) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 讀回目標資源、租戶把關並確認型別/ id 相符；回傳授權後資源供後續檢查。 */
  private async assertExists(
    resourceType: string, id: string, code: string, message: string, ctx: SmartContext,
  ): Promise<FhirResource> {
    const resource = await this.fhir.read(ctx.tenant, resourceType, id);
    const authorized = this.tenantAuthz.enforce(resource, ctx.tenant);
    if (authorized.resourceType !== resourceType || authorized.id !== id) {
      throw new BadRequestException({ code, message });
    }
    return authorized;
  }

  private refOf(resource: FhirResource, field: 'practitioner' | 'organization'): string | undefined {
    const ref = (resource as Record<string, { reference?: unknown }>)[field]?.reference;
    return typeof ref === 'string' ? ref : undefined;
  }

  private supervisorRef(resource: FhirResource): string | undefined {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueReference?: { reference?: unknown } }> }).extension;
    for (const e of exts ?? []) {
      if (e.url === SUPERVISOR_EXTENSION_URL && typeof e.valueReference?.reference === 'string') {
        return e.valueReference.reference;
      }
    }
    return undefined;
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
    if (key === '') throw new BadRequestException('practitioner-role requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private optionalId(value: unknown, label: string): string | null {
    if (value === undefined || value === null || value === '') return null;
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private category(value: unknown): LtcPersonnelCategory {
    if (typeof value !== 'string' || !LTC_PERSONNEL_CATEGORIES.includes(value as LtcPersonnelCategory)) {
      throw new BadRequestException('invalid category (長照人員類別白名單外)');
    }
    return value as LtcPersonnelCategory;
  }

  private active(value: unknown): boolean {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'boolean') throw new BadRequestException('invalid active (boolean)');
    return value;
  }

  private assertReadback(
    resource: FhirResource, practitionerId: string, organizationId: string, category: LtcPersonnelCategory, idempotencyKey: string,
  ): void {
    const row = resource as FhirResource & {
      identifier?: Array<{ system?: unknown; value?: unknown }>;
      code?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
    };
    const identifierOk = row.identifier?.some(
      (i) => i.system === PRACTITIONER_ROLE_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey,
    );
    const codeOk = row.code?.some((c) => c.coding?.some((x) => x.system === LTC_PERSONNEL_CATEGORY_SYSTEM && x.code === category));
    if (
      row.resourceType !== 'PractitionerRole'
      || !identifierOk
      || !codeOk
      || this.refOf(resource, 'practitioner') !== `Practitioner/${practitionerId}`
      || this.refOf(resource, 'organization') !== `Organization/${organizationId}`
    ) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'practitioner-role readback mismatch');
    }
  }
}
