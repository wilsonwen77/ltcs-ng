import { Body, Controller, Get, Inject, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { SmartAuthGuard } from '../auth/smart-auth.guard';
import { SmartContext, SMART_CONTEXT_KEY } from '../auth/smart-context';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { FhirUnavailableException } from '../common/authz-error';
import { scopesAllow } from '../auth/scope';
import { FhirResource, TenantAuthzService } from '../tenant/tenant-authz.service';
import { WritePipelineService } from '../fhir/write-pipeline.service';
import { FHIR_CLIENT, IFhirClient } from '../fhir/fhir-client.service';

export const FLAG_DEDUPE_SYSTEM = 'https://ltcs-ng.tw/fhir/flag-dedupe';
export const FLAG_CODE_SYSTEM = 'https://ltcs-ng.tw/fhir/flag-code';
const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';
const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';
/** 單頁上限；回傳數 < total 即視為「快照不完整」→ fail-closed (見 GET /flags)。 */
const SNAPSHOT_PAGE_LIMIT = 1000;

/** 排程/事件管線的告警 Flag (對應 reliability 的 FlagSink 介面)。 */
interface FlagBody {
  dedupeKey?: string;
  subject?: string;
  code?: string;
  severity?: 'info' | 'warning' | 'critical';
  message?: string;
  createdAt?: number;
  data?: Record<string, unknown>;
}

/**
 * 持久 FlagSink (BFF→FHIR 投影) + reconcile 完整權威快照產生。
 *
 * reliability 的 FlagSink(InMemory) 升級為 FHIR Flag 持久化：跨 process 重啟不重複/不丟。
 * - PUT /flags：idempotent upsert——以 dedupeKey 為 identifier，命中既有則更新內容但「保留首見
 *   createdAt」(對齊 FlagSink.upsert 語意)；否則原子建立 (conditionalCreate 防並發雙建)。
 * - POST /flags/resolve：對帳收斂關閉 → FHIR Flag.status=inactive (非硬刪)。
 * - GET /flags：🔴🔴 回「完整、權威、per-tenant」快照給 reconcile。若 HAPI 回傳數 < total
 *   (分頁/抓取不全) → fail-closed 丟 503，「絕不」交出部分快照 (否則 reconcile close-stale 誤關)。
 *   因 GET 以 token.tenant 的 _security 限定 + 出口 enforce，快照嚴格單租戶 → 對帳天然 per-tenant。
 */
@Controller('flags')
@UseGuards(SmartAuthGuard)
export class FlagsController {
  constructor(
    @Inject(FHIR_CLIENT) private readonly fhir: IFhirClient,
    private readonly tenantAuthz: TenantAuthzService,
    private readonly writePipeline: WritePipelineService,
  ) {}

  @Put()
  async upsert(@Req() req: Request, @Body() body: FlagBody | undefined, @Res({ passthrough: true }) res: Response) {
    const ctx = this.ctx(req);
    const dedupeKey = this.requireKey(body?.dedupeKey);
    if (!scopesAllow(ctx.scopes, 'Flag', 'c') || !scopesAllow(ctx.scopes, 'Flag', 'u')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'need Flag.c and Flag.u');
    }
    const existing = await this.findByKey(ctx, dedupeKey);
    if (existing) {
      const updated = await this.refresh(ctx, existing, body!, dedupeKey);
      res.status(200);
      return { dedupeKey, created: false, id: updated.id };
    }
    const flag = this.toFhir(body!, dedupeKey, this.startOf(body));
    const prepared = this.writePipeline.prepare(ctx, flag);
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    const { resource, created } = await this.fhir.conditionalCreate(
      ctx.tenant,
      'Flag',
      prepared,
      // 編碼 code 值：dedupeKey 含 ':' 等字元，在 If-None-Exist 原始查詢中須編碼，否則被 HAPI 當搜尋修飾子→400。
      `identifier=${FLAG_DEDUPE_SYSTEM}|${encodeURIComponent(dedupeKey)}&${sec.key}=${sec.value}`,
    );
    this.tenantAuthz.enforce(resource, ctx.tenant);
    if (!created) {
      // 🔴 M3 並發：他請求已先建 → 以本次內容刷新 (保留既有 createdAt)，否則本次 upsert 內容遺失。
      const updated = await this.refresh(ctx, resource, body!, dedupeKey);
      res.status(200);
      return { dedupeKey, created: false, id: updated.id };
    }
    res.status(201);
    return { dedupeKey, created: true, id: resource.id };
  }

  @Post('resolve')
  async resolve(@Req() req: Request, @Body() body: { dedupeKey?: string } | undefined) {
    const ctx = this.ctx(req);
    const dedupeKey = this.requireKey(body?.dedupeKey);
    if (!scopesAllow(ctx.scopes, 'Flag', 'u')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'need Flag.u');
    }
    const existing = await this.findByKey(ctx, dedupeKey);
    // Minor：只有「確有一筆 active→inactive」才回 resolved:true；不存在/非 active(inactive/entered-in-error/缺) → false。
    if (!existing || (existing as { status?: string }).status !== 'active') {
      return { dedupeKey, resolved: false };
    }
    const closed: FhirResource = { ...existing, status: 'inactive' };
    const prepared = this.writePipeline.prepare(ctx, closed);
    const updated = await this.fhir.update(ctx.tenant, 'Flag', existing.id as string, prepared);
    this.tenantAuthz.enforce(updated, ctx.tenant);
    return { dedupeKey, resolved: true };
  }

  @Get()
  async list(@Req() req: Request) {
    const ctx = this.ctx(req);
    if (!scopesAllow(ctx.scopes, 'Flag', 's')) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'need Flag.s');
    }
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 註：此 HAPI 的 Flag `status` 搜尋參數不可靠(實測回 0)，故不靠 HAPI 過濾狀態；
    // 改抓「本租戶全部 Flag」(_total=accurate 取精確 total) 再於 BFF 端篩 active。
    const bundle = await this.fhir.search(ctx.tenant, 'Flag', {
      [sec.key]: sec.value,
      _count: String(SNAPSHOT_PAGE_LIMIT),
      _total: 'accurate',
    });
    this.tenantAuthz.enforce(bundle, ctx.tenant); // 出口複驗：任一他租戶 entry → 403 (快照嚴格單租戶)
    // 只計「match-mode 的 Flag」entry (排除 include/非 Flag，避免偽裝完整)。
    const matchEntries = (Array.isArray(bundle.entry) ? bundle.entry : []).filter(
      (e) => e.resource?.resourceType === 'Flag' && (e.search?.mode ?? 'match') === 'match',
    );
    const total = (bundle as { total?: number }).total;
    const hasNext = ((bundle as { link?: Array<{ relation?: string }> }).link ?? []).some(
      (l) => l.relation === 'next',
    );
    // 🔴🔴 完整性 fail-closed (Codex Major)：total 必須是精確數字、取回的全集 match 數不少於 total、且無 next
    // 分頁；任一不滿足＝無法證明「完整權威快照」→ 拒交部分集合 (保護 reconcile close-stale 不誤關)。
    // (完整性以「全集」判定；active 篩選在證明完整之後於 BFF 端進行。)
    if (typeof total !== 'number' || matchEntries.length < total || hasNext) {
      throw new FhirUnavailableException(
        `flag snapshot unverifiable/incomplete (match=${matchEntries.length}, total=${String(total)}, hasNext=${hasNext}); refusing partial set`,
      );
    }
    const flags = matchEntries
      .map((e) => e.resource as FhirResource)
      .filter((r) => (r as { status?: string }).status === 'active') // reconcile 只需 active 告警
      .map((r) => this.fromFhir(r));
    return { tenant: ctx.tenant, complete: true, flags };
  }

  // ---- helpers ----
  private ctx(req: Request): SmartContext {
    return (req as unknown as Record<string, SmartContext>)[SMART_CONTEXT_KEY];
  }

  private requireKey(k: string | undefined): string {
    const key = typeof k === 'string' ? k.trim() : '';
    // 與 claims 同：進查詢字串，限安全字元集防注入 (dedupeKey 含 : 分隔)。
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(key)) {
      throw new AuthzForbiddenException(AuthzCode.INSUFFICIENT_SCOPE, 'invalid dedupeKey');
    }
    return key;
  }

  private async findByKey(ctx: SmartContext, dedupeKey: string): Promise<FhirResource | undefined> {
    const sec = this.tenantAuthz.tenantSearchParam(ctx.tenant);
    // 以 _security 搜尋本租戶 Flag，再於 BFF 端比對 identifier。
    // 註：此 HAPI 對 Flag 的 identifier 搜尋參數採「異步索引」(實測對剛建資源延遲數秒)；
    // _security 索引較可靠，故走 _security + BFF 比對，避免 read-after-write 找不到。
    const bundle = await this.fhir.search(ctx.tenant, 'Flag', {
      [sec.key]: sec.value,
      _count: String(SNAPSHOT_PAGE_LIMIT),
      _total: 'accurate',
    });
    const entries = (Array.isArray(bundle.entry) ? bundle.entry : []).filter(
      (e) => e.resource?.resourceType === 'Flag' && (e.search?.mode ?? 'match') === 'match',
    );
    const found = entries
      .map((e) => e.resource)
      .find(
        (r): r is FhirResource =>
          !!r &&
          ((r as { identifier?: Array<{ system?: string; value?: string }> }).identifier ?? []).some(
            (i) => i.system === FLAG_DEDUPE_SYSTEM && i.value === dedupeKey,
          ),
      );
    if (found) {
      // 🔴 Critical (Codex)：出口租戶複驗。若搜尋被旁路而撈到他租戶 Flag，enforce 會 403，
      // 杜絕「取他租戶 Flag 的 id → 蓋成本租戶後 update」的跨租戶奪取。
      this.tenantAuthz.enforce(found, ctx.tenant);
      return found;
    }
    // 🔴 Major (Codex)：找不到時，若集合不完整(分頁未竟/缺 total) 則「無法確認不存在」→ fail-closed，
    // 不得當作不存在而往下建立(可能超過 1000 筆的既有 Flag 被漏看 → 重複建立/誤判)。
    const total = (bundle as { total?: number }).total;
    const hasNext = ((bundle as { link?: Array<{ relation?: string }> }).link ?? []).some((l) => l.relation === 'next');
    if (typeof total !== 'number' || entries.length < total || hasNext) {
      throw new FhirUnavailableException(
        `findByKey cannot confirm absence (entries=${entries.length}, total=${String(total)}, hasNext=${hasNext})`,
      );
    }
    return undefined;
  }

  /** 以本次內容刷新既有 Flag，但保留首見 createdAt (period.start)；對齊 FlagSink.upsert 語意。回更新後資源。 */
  private async refresh(ctx: SmartContext, existing: FhirResource, body: FlagBody, dedupeKey: string): Promise<FhirResource> {
    const flag = this.toFhir(body, dedupeKey, this.existingStart(existing) ?? this.startOf(body));
    const prepared = this.writePipeline.prepare(ctx, flag);
    const updated = await this.fhir.update(ctx.tenant, 'Flag', existing.id as string, prepared);
    this.tenantAuthz.enforce(updated, ctx.tenant);
    return updated;
  }

  private startOf(body: FlagBody | undefined): string {
    return new Date(typeof body?.createdAt === 'number' ? body.createdAt : Date.now()).toISOString();
  }

  private existingStart(r: FhirResource): string | undefined {
    return (r as { period?: { start?: string } }).period?.start;
  }

  private toFhir(body: FlagBody, dedupeKey: string, start: string): FhirResource {
    const ext: Array<{ url: string; valueString: string }> = [];
    if (body.severity) ext.push({ url: FLAG_SEVERITY_EXT, valueString: body.severity });
    if (body.data) ext.push({ url: FLAG_DATA_EXT, valueString: JSON.stringify(body.data) });
    return {
      resourceType: 'Flag',
      status: 'active',
      identifier: [{ system: FLAG_DEDUPE_SYSTEM, value: dedupeKey }],
      ...(body.subject ? { subject: { reference: body.subject } } : {}),
      code: { coding: body.code ? [{ system: FLAG_CODE_SYSTEM, code: body.code }] : [], text: body.message },
      period: { start },
      ...(ext.length ? { extension: ext } : {}),
    } as FhirResource;
  }

  private fromFhir(r: FhirResource): FlagBody & { dedupeKey: string } {
    const ident = ((r as { identifier?: Array<{ system?: string; value?: string }> }).identifier ?? []).find(
      (i) => i.system === FLAG_DEDUPE_SYSTEM,
    );
    const code = (r as { code?: { coding?: Array<{ code?: string }>; text?: string } }).code;
    const ext = (r as { extension?: Array<{ url: string; valueString?: string }> }).extension ?? [];
    const sev = ext.find((e) => e.url === FLAG_SEVERITY_EXT)?.valueString as FlagBody['severity'];
    const dataRaw = ext.find((e) => e.url === FLAG_DATA_EXT)?.valueString;
    const start = (r as { period?: { start?: string } }).period?.start;
    return {
      dedupeKey: ident?.value ?? '',
      subject: (r as { subject?: { reference?: string } }).subject?.reference,
      code: code?.coding?.[0]?.code,
      severity: sev,
      message: code?.text,
      createdAt: start ? Date.parse(start) : undefined,
      ...(dataRaw ? { data: safeParse(dataRaw) } : {}),
    };
  }
}

function safeParse(s: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
