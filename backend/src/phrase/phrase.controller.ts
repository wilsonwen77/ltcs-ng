import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
  PHRASE_CATEGORIES,
  PHRASE_CATEGORY_SYSTEM,
  PHRASE_CONTENT_EXT,
  PHRASE_IDEMPOTENCY_SYSTEM,
  PHRASE_PROFILE,
  PHRASE_TITLE_EXT,
  PhraseCategory,
  SubmitPhraseBody,
  UpdatePhraseBody,
} from './phrase.contract';

/**
 * 片語庫 API（Basic/LtcsPhrase）。建片語（分類白名單）→讀／列表（可依分類過濾）→更新／刪除。
 * 多租戶逐筆隔離（以呼叫者租戶蓋章；跨租戶讀寫→403）＋內容指紋冪等＋readback。
 * 🔴 純院內片語範本：無對外發送／金額；片語非病人資料→patient-scope 一律 403（機構層資產）。
 * 🔴 本輪只建結構＋11 分類＋CRUD，不臆造任何片語文字（真系統片語內容待爬）。
 */
@Controller('phrases')
@UseGuards(SmartAuthGuard)
export class PhraseController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Post()
  async createPhrase(
    @Req() req: Request,
    @Headers('idempotency-key') idemHeader: string | undefined,
    @Body() body: SubmitPhraseBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'c');

    const idempotencyKey = this.idempotencyKey(idemHeader);
    const category = this.category(body?.category);
    const title = this.freeText(body?.title, 'title', 200);
    const content = this.freeText(body?.content, 'content', 4000);

    // 內容指紋涵蓋所有業務欄位（同鍵不同內容→409）。
    const fingerprint = contentFingerprint({ category, title, content });

    const resource = {
      resourceType: 'Basic',
      meta: { profile: [PHRASE_PROFILE] },
      identifier: [
        { system: PHRASE_IDEMPOTENCY_SYSTEM, value: idempotencyKey },
        fingerprintIdentifier(fingerprint),
      ],
      code: { coding: [{ system: PHRASE_CATEGORY_SYSTEM, code: category }] },
      extension: [
        { url: PHRASE_TITLE_EXT, valueString: title },
        { url: PHRASE_CONTENT_EXT, valueString: content },
      ],
      created: new Date().toISOString().slice(0, 10),
    } as FhirResource;
    const prepared = this.writePipeline.prepare(ctx, resource);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const ifNoneExist =
      `identifier=${PHRASE_IDEMPOTENCY_SYSTEM}|${encodeURIComponent(idempotencyKey)}`
      + `&${sec.key}=${sec.value}`;
    const { resource: landed, created } = await this.fhir.conditionalCreate(
      ctx.tenant, 'Basic', prepared, ifNoneExist,
    );

    const landedId = this.landedId(landed);
    const readback = await this.fhir.read(ctx.tenant, 'Basic', landedId);
    const authorized = this.tenantAuthz.enforce(readback, ctx.tenant);
    // 同鍵不同內容→409（命中既有筆時比對內容指紋）。
    if (!created) {
      assertIdempotentContentMatch(
        authorized, fingerprint,
        'LTCS-PHRASE-409-IDEMPOTENCY-CONFLICT',
        'LTCS-PHRASE-409-IDEMPOTENCY-NO-FINGERPRINT',
      );
    }
    this.assertReadback(authorized, category, idempotencyKey);
    res.status(created ? 201 : 200);
    return { created, resource: authorized };
  }

  /**
   * 片語列表（唯讀）：本租戶片語，可選 ?category 過濾（11 類白名單外→400）。
   * 🔴 只允許 user/system 層；patient 層一律 403（片語非病人資料）。
   */
  @Get()
  async listPhrases(
    @Req() req: Request,
    @Query('category') categoryRaw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ total: number; entries: FhirResource[] }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');

    const categoryFilter = this.optionalCategory(categoryRaw);

    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const query: Record<string, string> = { [sec.key]: sec.value };
    // 以 FHIR code 搜尋參數下推分類過濾（system|code）；仍保留下方逐筆 categoryOf 防禦縱深。
    if (categoryFilter !== null) {
      query.code = `${PHRASE_CATEGORY_SYSTEM}|${categoryFilter}`;
    }
    const bundle = await this.fhir.search(ctx.tenant, 'Basic', query);
    this.assertBundle(bundle);
    const authorized = this.tenantAuthz.enforce(bundle, ctx.tenant);

    const entries: FhirResource[] = [];
    for (const r of this.phrasesOf(authorized)) {
      if (categoryFilter !== null && this.categoryOf(r) !== categoryFilter) continue;
      entries.push(r);
    }
    res.status(200);
    return { total: entries.length, entries };
  }

  /** 讀單一片語（唯讀；跨租戶→enforce 擋下 403）。 */
  @Get(':id')
  async getPhrase(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ resource: FhirResource }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');

    const id = this.fhirId(idRaw, 'id');
    const authorized = await this.readPhrase(ctx, id);
    res.status(200);
    return { resource: authorized };
  }

  /** 更新片語標題／內容（分類不可改）。讀現狀 enforce(ctx.tenant)→跨租戶即 403。 */
  @Post(':id')
  async updatePhrase(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Body() body: UpdatePhraseBody | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ resource: FhirResource }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'u');

    const id = this.fhirId(idRaw, 'id');
    const nextTitle = this.optionalText(body?.title, 'title', 200);
    const nextContent = this.optionalText(body?.content, 'content', 4000);
    if (nextTitle === null && nextContent === null) {
      throw new BadRequestException('phrase update 需提供 title 或 content 至少一項');
    }

    const existing = await this.readPhrase(ctx, id);
    const title = nextTitle ?? this.extractExt(existing, PHRASE_TITLE_EXT);
    const content = nextContent ?? this.extractExt(existing, PHRASE_CONTENT_EXT);

    const updated = this.writePipeline.prepare(ctx, {
      ...existing,
      extension: [
        { url: PHRASE_TITLE_EXT, valueString: title },
        { url: PHRASE_CONTENT_EXT, valueString: content },
      ],
    } as FhirResource);
    await this.fhir.update(ctx.tenant, 'Basic', id, updated);

    const authorized = await this.readPhrase(ctx, id);
    res.status(200);
    return { resource: authorized };
  }

  /** 刪除片語。讀現狀 enforce(ctx.tenant)→跨租戶即 403（刪除前先確認歸屬本租戶且確為片語）。 */
  @Delete(':id')
  async deletePhrase(
    @Req() req: Request,
    @Param('id') idRaw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ deleted: true; id: string }> {
    const ctx = this.ctx(req);
    this.rejectPatientScope(ctx);
    this.requireScope(ctx, 'Basic', 'r');
    this.requireScope(ctx, 'Basic', 'd');

    const id = this.fhirId(idRaw, 'id');
    await this.readPhrase(ctx, id); // 歸屬／型別驗證：跨租戶→403、非片語→400
    await this.fhir.delete(ctx.tenant, 'Basic', id);
    res.status(200);
    return { deleted: true, id };
  }

  // ── helpers ──

  /** 讀單筆並 enforce(ctx.tenant)；跨租戶→403、非片語→400-NOT-FOUND。 */
  private async readPhrase(ctx: SmartContext, id: string): Promise<FhirResource> {
    const existing = await this.fhir.read(ctx.tenant, 'Basic', id);
    const authorized = this.tenantAuthz.enforce(existing, ctx.tenant);
    if (authorized.resourceType !== 'Basic' || authorized.id !== id
      || !this.hasPhraseCategory(authorized)) {
      throw new BadRequestException({ code: 'LTCS-PHRASE-400-NOT-FOUND', message: '找不到片語' });
    }
    return authorized;
  }

  private hasPhraseCategory(resource: FhirResource): boolean {
    return this.categoryOf(resource) !== null;
  }

  private categoryOf(resource: FhirResource): PhraseCategory | null {
    const coding = (resource as { code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }).code?.coding;
    if (!Array.isArray(coding)) return null;
    for (const c of coding) {
      if (c.system === PHRASE_CATEGORY_SYSTEM
        && typeof c.code === 'string'
        && PHRASE_CATEGORIES.includes(c.code as PhraseCategory)) {
        return c.code as PhraseCategory;
      }
    }
    return null;
  }

  private extractExt(resource: FhirResource, url: string): string {
    const exts = (resource as { extension?: Array<{ url?: unknown; valueString?: unknown }> }).extension;
    if (Array.isArray(exts)) {
      for (const e of exts) {
        if (e.url === url && typeof e.valueString === 'string') return e.valueString;
      }
    }
    return '';
  }

  private phrasesOf(bundle: FhirResource): FhirResource[] {
    const out: FhirResource[] = [];
    for (const entry of this.entriesOf(bundle)) {
      const r = entry.resource as FhirResource | undefined;
      if (!r || r.resourceType !== 'Basic' || !this.hasPhraseCategory(r)) continue;
      out.push(r);
    }
    return out;
  }

  private entriesOf(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const entry = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(entry) ? entry : [];
  }

  /** search 必須回合法 searchset Bundle（resourceType=Bundle、type=searchset、entry 為陣列或缺）；否則上游異常→503（不假綠）。 */
  private assertBundle(bundle: FhirResource): void {
    const b = bundle as { resourceType?: unknown; type?: unknown; entry?: unknown };
    if (!b || typeof b !== 'object' || b.resourceType !== 'Bundle'
      || b.type !== 'searchset'
      || (b.entry !== undefined && !Array.isArray(b.entry))) {
      throw new ServiceUnavailableException({
        code: 'LTCS-PHRASE-503-MALFORMED-BUNDLE',
        message: '片語查詢回應非合法 searchset Bundle',
      });
    }
  }

  private landedId(landed: FhirResource): string {
    const id = typeof landed.id === 'string' ? landed.id.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') {
      throw new ForbiddenException({ code: 'LTCS-PHRASE-403-NO-ID', message: 'phrase 寫入結果缺少可驗證的識別碼' });
    }
    return id;
  }

  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private rejectPatientScope(ctx: SmartContext): void {
    if (hasPatientScope(ctx.scopes)) {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'phrase 非病人資料，patient-scope 不得管理或讀取');
    }
  }

  private requireScope(ctx: SmartContext, resourceType: string, operation: 'r' | 'c' | 'u' | 'd'): void {
    if (!scopesAllow(ctx.scopes, resourceType, operation)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, `need ${resourceType}.${operation}`);
    }
  }

  private idempotencyKey(value: string | undefined): string {
    const key = typeof value === 'string' ? value.trim() : '';
    if (key === '') throw new BadRequestException('phrase requires non-empty Idempotency-Key header');
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key has invalid characters');
    return key;
  }

  private category(value: unknown): PhraseCategory {
    if (typeof value !== 'string' || !PHRASE_CATEGORIES.includes(value as PhraseCategory)) {
      throw new BadRequestException('invalid category (需為 11 類片語分類之一)');
    }
    return value as PhraseCategory;
  }

  private optionalCategory(value: unknown): PhraseCategory | null {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !PHRASE_CATEGORIES.includes(value as PhraseCategory)) {
      throw new BadRequestException('invalid category filter');
    }
    return value as PhraseCategory;
  }

  private freeText(value: unknown, label: string, max: number): string {
    const t = typeof value === 'string' ? value.trim() : '';
    if (t === '') throw new BadRequestException(`phrase 需填 ${label}`);
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private optionalText(value: unknown, label: string, max: number): string | null {
    if (value === undefined || value === null) return null;
    const t = typeof value === 'string' ? value.trim() : '';
    if (t === '') return null;
    if (t.length > max) throw new BadRequestException(`${label} too long`);
    return t;
  }

  private fhirId(value: unknown, label: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9\-.]{1,64}$/.test(id) || id === '.' || id === '..') throw new BadRequestException(`invalid ${label}`);
    return id;
  }

  private assertReadback(
    resource: FhirResource,
    category: PhraseCategory,
    idempotencyKey: string,
  ): void {
    const row = resource as FhirResource & {
      identifier?: Array<{ system?: unknown; value?: unknown }>;
    };
    const identifierOk = row.identifier?.some(
      (i) => i.system === PHRASE_IDEMPOTENCY_SYSTEM && i.value === idempotencyKey,
    );
    if (
      row.resourceType !== 'Basic'
      || this.categoryOf(resource) !== category
      || !identifierOk
    ) {
      throw new ForbiddenException({ code: 'LTCS-PHRASE-403-READBACK', message: 'phrase readback mismatch' });
    }
  }
}
