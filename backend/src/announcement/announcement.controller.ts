import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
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
  ANNOUNCEMENT_AUDIENCE_EXT,
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_CATEGORY_SYSTEM,
  ANNOUNCEMENT_IDEMPOTENCY_SYSTEM,
  ANNOUNCEMENT_PROFILE,
  ANNOUNCEMENT_PUBLISHED_STATUS,
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_SYSTEM_SCOPE_RESOURCE,
  ANNOUNCEMENT_SYSTEM_TENANT,
  ANNOUNCEMENT_TRANSITIONS,
  ANNOUNCEMENT_UPDATE_STATUSES,
  AnnouncementCategory,
  AnnouncementStatus,
  AnnouncementUpdateStatus,
  SubmitAnnouncementBody,
  UpdateAnnouncementStatusBody,
} from './announcement.contract';

/**
 * 公告 API（Communication/LtcsAnnouncement）。建立草稿→發布／下架（狀態機）→列表。
 * 機構公告限本租戶讀寫；系統公告以保留租戶碼蓋章、跨租戶唯讀（列表合併時 enforce(保留碼)）。
 * 純院內公告記錄：無對外發送／推播／email／SMS。公告非病人資料→patient-scope 一律 403（不得管公告）。
 */
@Controller('announcements')
@UseGuards(SmartAuthGuard)
export class AnnouncementController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createAnnouncement(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitAnnouncementBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Communication', 'r');
    this.requireScope(ctx, 'Communication', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const category = this.category(body?.category);
    const title = this.freeText(body?.title, 'title', 200);
    const content = this.freeText(body?.content, 'content', 4000);
    const audience = this.audience(body?.audience);

    // 🔴 類型／租戶一致性：系統公告須由系統租戶建立；機構公告不得由系統租戶建立。
    this.assertCategoryTenant(category, ctx.tenant);
    // 🔴 雙鎖第二道（退修2輪 Major）：建系統公告除 tenant===保留碼外，另須專屬 scope（特權不押單一 claim）。
    if (category === 'system') this.assertSystemAnnouncementPrivilege(ctx);

    // 內容指紋涵蓋所有業務欄位（同鍵不同內容→409）。
    const fingerprint = contentFingerprint({ category, title, content, audience });

    const resource = {
      resourceType: 'Communication',
      meta: { profile: [ANNOUNCEMENT_PROFILE] },
      identifier: [
        { system: ANNOUNCEMENT_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        fingerprintIdentifier(fingerprint),
      ],
      status: 'preparation',
      category: [{ coding: [{ system: ANNOUNCEMENT_CATEGORY_SYSTEM, code: category }] }],
      topic: { text: title },
      payload: [{ contentString: content }],
      extension: [{ url: ANNOUNCEMENT_AUDIENCE_EXT, valueString: audience }],
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${ANNOUNCEMENT_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant, 'Communication', prepared, ifNoneExist,
    );

    const landedId = this.landedId(landed);
    const readback = await this.fhir.read(ctx.tenant, 'Communication', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    // 同鍵不同內容→409（命中既有筆時比對內容指紋）。
    if (!created) {
      assertIdempotentContentMatch(
        authorized, fingerprint,
        'LTCS-ANNOUNCEMENT-409-IDEMPOTENCY-CONFLICT',
        'LTCS-ANNOUNCEMENT-409-IDEMPOTENCY-NO-FINGERPRINT',
      );
    }
    this.assertReadback(authorized, category, idempotencyKey, 'preparation');
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /** 推進公告狀態（in-progress 發布 | stopped 下架），enforce 合法轉移；發布時記錄 sent。 */
  @Post(':id/status')
  async updateStatus(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Body() body: UpdateAnnouncementStatusBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Communication', 'r');
    this.requireScope(ctx, 'Communication', 'u');

    const id = this.fhirId(idRaw, 'id');
    const target = this.updateStatusTarget(body?.status);

    // 讀現狀並 enforce(ctx.tenant)：系統公告標保留碼，機構租戶在此即被 CROSS_TENANT 擋下（唯讀保證）。
    const existing = await this.fhir.read(ctx.tenant, 'Communication', id);
    const authorizedExisting = this.tenantAuthz.enforce(existing, ctx.tenant);
    if (authorizedExisting.resourceType !== 'Communication' || authorizedExisting.id !== id
      || !this.hasAnnouncementCategory(authorizedExisting)) {
      throw new BadRequestException({ code: 'LTCS-ANNOUNCEMENT-400-NOT-FOUND', message: '找不到公告' });
    }
    // 🔴 雙鎖第二道（退修2輪 Major）：管理系統公告（發布/下架）同樣須專屬 scope，特權不押單一 tenant claim。
    if (this.categoryOf(authorizedExisting) === 'system') this.assertSystemAnnouncementPrivilege(ctx);
    // enforce 合法狀態轉移：from 現狀 → 目標必須在 ANNOUNCEMENT_TRANSITIONS。
    const from = this.currentStatus(authorizedExisting);
    if (!ANNOUNCEMENT_TRANSITIONS[from].includes(target)) {
      throw new BadRequestException({
        code: 'LTCS-ANNOUNCEMENT-400-INVALID-TRANSITION',
        message: `非法狀態轉移：${from} → ${target}`,
      });
    }

    const updated = {
      ...authorizedExisting,
      status: target,
      // 發布時記錄 sent（內部時間戳，無對外送出）。
      ...(target === 'in-progress' ? { sent: new Date().toISOString() } : {}),
    } as FhirResource;
    await this.fhir.update(ctx.tenant, 'Communication', id, updated);

    const readback = await this.fhir.read(ctx.tenant, 'Communication', id);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    if (authorized.resourceType !== 'Communication'
      || (authorized as { status?: unknown }).status !== target
      || !this.hasAnnouncementCategory(authorized)) {
      throw new ForbiddenException({ code: 'LTCS-ANNOUNCEMENT-403-READBACK', message: 'announcement status readback mismatch' });
    }
    res.status(200);
    return { resource: authorized };
  }

  /**
   * 公告列表（唯讀）：本租戶公告（機構）＋（機構租戶時）已發布的系統公告（跨租戶唯讀）。
   * 🔴 只允許 user/system 層；patient 層一律 403（公告非病人資料、不得管）。
   * 可選 ?status / ?category 過濾。
   */
  @Get()
  async listAnnouncements(
    @Req() req: Request,
    @Query('status') statusRaw: unknown,
    @Query('category') categoryRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Communication', 'r');

    const statusFilter = this.optionalStatus(statusRaw);
    const categoryFilter = this.optionalCategory(categoryRaw);

    const entries: FhirResource[] = [];

    // Part A：本租戶公告（含系統租戶 caller 時其自身的系統公告）。
    const ownSec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ownBundle = await this.fhir.search(ctx.tenant, 'Communication', {
      [ownSec.key]: ownSec.value,
    });
    this.assertBundle(ownBundle);
    const authorizedOwn = this.tenantAuthz.enforce(ownBundle, ctx.tenant);
    for (const r of this.announcementsOf(authorizedOwn)) entries.push(r);

    // Part B：跨租戶唯讀——機構租戶讀「已發布的系統公告」。系統租戶自身已在 Part A，故跳過。
    if (ctx.tenant !== ANNOUNCEMENT_SYSTEM_TENANT) {
      const sysSec = this.tenantAuthz.tenantSearchParam(ANNOUNCEMENT_SYSTEM_TENANT);
      const sysBundle = await this.fhir.search(ANNOUNCEMENT_SYSTEM_TENANT, 'Communication', {
        [sysSec.key]: sysSec.value,
      });
      this.assertBundle(sysBundle);
      // 🔴 跨租戶唯讀核心：對系統部分 enforce(保留碼)——完整複用 fail-closed，僅比對租戶換成保留碼。
      const authorizedSys = this.tenantAuthz.enforce(sysBundle, ANNOUNCEMENT_SYSTEM_TENANT);
      for (const r of this.announcementsOf(authorizedSys)) {
        // 只回「系統類型且已發布」的系統公告（唯讀對外可見面）。
        if (this.categoryOf(r) !== 'system') continue;
        if ((r as { status?: unknown }).status !== ANNOUNCEMENT_PUBLISHED_STATUS) continue;
        entries.push(r);
      }
    }

    const filtered = entries.filter((r) =>
      (statusFilter === null || (r as { status?: unknown }).status === statusFilter)
      && (categoryFilter === null || this.categoryOf(r) === categoryFilter),
    );
    res.status(200);
    return { total: filtered.length, entries: filtered };
  }

  // ── helpers ──

  private assertCategoryTenant(category: AnnouncementCategory, tenant: string): void {
    const isSystemTenant = tenant === ANNOUNCEMENT_SYSTEM_TENANT;
    if (category === 'system' && !isSystemTenant) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, '系統公告僅限系統租戶建立');
    }
    if (category === 'institution' && isSystemTenant) {
      throw new BadRequestException({
        code: 'LTCS-ANNOUNCEMENT-400-CATEGORY-TENANT',
        message: '系統租戶不得建立機構公告',
      });
    }
  }

  /** 系統公告管理特權（雙鎖第二道）：須持專屬 scope；缺→403（穩定 INSUFFICIENT_SCOPE 碼）。 */
  private assertSystemAnnouncementPrivilege(ctx: SmartContext): void {
    this.requireScope(ctx, ANNOUNCEMENT_SYSTEM_SCOPE_RESOURCE, 'c');
  }

  private hasAnnouncementCategory(resource: FhirResource): boolean {
    return this.categoryOf(resource) !== null;
  }

  private categoryOf(resource: FhirResource): AnnouncementCategory | null {
    const categories = (resource as { category?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }> }).category;
    if (!Array.isArray(categories)) return null;
    for (const c of categories) {
      for (const coding of c.coding ?? []) {
        if (coding.system === ANNOUNCEMENT_CATEGORY_SYSTEM
          && typeof coding.code === 'string'
          && ANNOUNCEMENT_CATEGORIES.includes(coding.code as AnnouncementCategory)) {
          return coding.code as AnnouncementCategory;
        }
      }
    }
    return null;
  }

  private currentStatus(resource: FhirResource): AnnouncementStatus {
    const s = (resource as { status?: unknown }).status;
    if (typeof s !== 'string' || !ANNOUNCEMENT_STATUSES.includes(s as AnnouncementStatus)) {
      throw new BadRequestException({ code: 'LTCS-ANNOUNCEMENT-400-BAD-STATE', message: '公告現狀無效' });
    }
    return s as AnnouncementStatus;
  }

  private announcementsOf(bundle: FhirResource): FhirResource[] {
    const out: FhirResource[] = [];
    for (const entry of this.entriesOf(bundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Communication' || !this.hasAnnouncementCategory(r)) continue;
      out.push(r);
    }
    return out;
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  /** search 必須回 searchset Bundle；否則上游異常→503（不假綠）。 */
  private assertBundle(bundle: FhirResource): void {
    if (!bundle || typeof bundle !== 'object' || bundle.resourceType !== 'Bundle') {
      throw new ServiceUnavailableException({
        code: 'LTCS-ANNOUNCEMENT-503-MALFORMED-BUNDLE',
        message: '公告查詢回應非合法 Bundle',
      });
    }
  }

  private landedId(landed: FhirResource): string {
    const id = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new ForbiddenException({ code: 'LTCS-ANNOUNCEMENT-403-NO-ID', message: 'announcement 寫入結果缺少可驗證的識別碼' });
    }
    return id;
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private rejectPatientScope(ctx: SmartContext): void {
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'announcement 非病人資料，patient-scope 不得管理或讀取');
    }
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c' | 'u'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('announcement requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private category(value: unknown): AnnouncementCategory {
    if (typeof value !== 'string' || !ANNOUNCEMENT_CATEGORIES.includes(value as AnnouncementCategory)) {
      throw new BadRequestException('invalid category (system | institution)');
    }
    return value as AnnouncementCategory;
  }

  private freeText(value: unknown, label: string, max: number): string {
    const t = typeof value === 'string' ? value.trim() : '';
    if (t === '') throw new BadRequestException(`announcement 需填 ${label}`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private audience(value: unknown): string {
    const a = typeof value === 'string' ? value.trim() : '';
    if (a === '') throw new BadRequestException('announcement 需填目標對象（audience）');
    if (a.length > 100) throw new BadRequestException('audience too long');
    return a;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private updateStatusTarget(value: unknown): AnnouncementUpdateStatus {
    if (typeof value !== 'string' || !ANNOUNCEMENT_UPDATE_STATUSES.includes(value as AnnouncementUpdateStatus)) {
      throw new BadRequestException('invalid status (in-progress | stopped)');
    }
    return value as AnnouncementUpdateStatus;
  }

  private optionalStatus(value: unknown): AnnouncementStatus | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !ANNOUNCEMENT_STATUSES.includes(value as AnnouncementStatus)) {
      throw new BadRequestException('invalid status filter');
    }
    return value as AnnouncementStatus;
  }

  private optionalCategory(value: unknown): AnnouncementCategory | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !ANNOUNCEMENT_CATEGORIES.includes(value as AnnouncementCategory)) {
      throw new BadRequestException('invalid category filter');
    }
    return value as AnnouncementCategory;
  }

  private assertReadback(
    resource: FhirResource,
    category: AnnouncementCategory,
    idempotencyKey: string,
    status: string,
  ): void {
    const row = resource as FhirResource & {
      status?: unknown;
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some(
      (i) => i.system === ANNOUNCEMENT_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey,
    );
    if (
      row.resourceType !== 'Communication'
      || row.status !== status
      || this.categoryOf(resource) !== category
      || !identifierOk
    ) {
      throw new ForbiddenException({ code: 'LTCS-ANNOUNCEMENT-403-READBACK', message: 'announcement readback mismatch' });
    }
  }
}
