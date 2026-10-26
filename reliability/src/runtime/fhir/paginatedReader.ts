import type { LicenseRecord } from "../../domain/scheduler/licenseExpiryScan";
import type { IncidentRecord } from "../../domain/scheduler/incidentDeadlineScan";
import type { TenantRecordReader } from "../liveReconcile";

/**
 * 正式 FHIR（或 BFF 投影）分頁讀取器，取代 demo inMemoryTenantReader。
 *
 * 🔴 完整性契約（close-stale 的 live 啟用硬門檻）：recordsFor(tenant) 必須把該租戶的 licenses/incidents
 * 【所有分頁讀盡】才回；**任一頁抓取失敗/逾時/格式不符 → 整體 fail-closed 拋錯、絕不回部分資料**。
 * 原因：reconcileToStore 的 close-stale 會關閉「不在 input 內」的既有告警；若拿到部分資料就 reconcile，
 * 會把「其實還在、只是沒讀到的那幾頁」的有效告警誤關。故本讀取器寧可拋錯讓該租戶本輪跳過，也不交半套。
 *
 * HTTP 契約（簡化、FHIR Bundle-like 游標分頁）：
 *   GET {base}/tenants                         -> 200 { items: string[], next: string|null }
 *   GET {base}/tenants/{tenant}/licenses       -> 200 { items: LicenseRecord[], next: string|null }
 *   GET {base}/tenants/{tenant}/incidents      -> 200 { items: IncidentRecord[], next: string|null }
 * next 為「下一頁的絕對 URL」或 null（最後一頁）。非 2xx、body 非 JSON、items 非陣列、next 型別不符 → 拋。
 */
export interface PaginatedReaderOptions {
  /** 每次 HTTP 請求（含讀 body）的逾時毫秒。 */
  timeoutMs?: number;
  /** 單一清單的分頁數上限（防游標成環/失控）。 */
  maxPages?: number;
  /** 注入 fetch（測試用）；預設全域 fetch。 */
  fetchImpl?: typeof fetch;
}

export class PaginatedTenantReader implements TenantRecordReader {
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly fetchImpl: typeof fetch;

  private readonly origin: string;

  constructor(baseUrl: string, opts: PaginatedReaderOptions = {}) {
    if (!baseUrl) throw new Error("PaginatedTenantReader: baseUrl 不可為空");
    this.base = baseUrl.replace(/\/+$/, ""); // 去尾斜線
    // base 必須是合法 http(s) 絕對 URL；取 origin 供 next 同源檢查（防游標指向他站＝SSRF/跨來源逃逸）。
    let parsed: URL;
    try {
      parsed = new URL(this.base);
    } catch {
      throw new Error(`PaginatedTenantReader: baseUrl 非合法 URL：${baseUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(`PaginatedTenantReader: baseUrl 需 http(s)：${baseUrl}`);
    // 拒 query/fragment（Codex r2）：本類以字串串接路徑，base 帶 ?query/#frag 會被無聲吞掉、使請求打到錯的位址
    // 而仍「正常」回空集合→誤判完整。要求 base 為純 origin+path。
    if (parsed.search !== "" || parsed.hash !== "") throw new Error(`PaginatedTenantReader: baseUrl 不可帶 query/fragment：${baseUrl}`);
    this.origin = parsed.origin;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxPages = opts.maxPages ?? 10_000;
    // 防環守門參數本身必須有效（Codex：maxPages=NaN/Infinity 會停用防環）。
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs <= 0) throw new Error("PaginatedTenantReader: timeoutMs 必須為正整數");
    if (!Number.isInteger(this.maxPages) || this.maxPages <= 0) throw new Error("PaginatedTenantReader: maxPages 必須為正整數");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async tenants(): Promise<string[]> {
    const items = await this.fetchAllPages<unknown>(`${this.base}/tenants`);
    const out: string[] = [];
    for (const it of items) {
      if (typeof it !== "string" || it === "") throw new Error(`PaginatedTenantReader.tenants: 非字串租戶項 ${JSON.stringify(it)}`);
      out.push(it);
    }
    return [...new Set(out)]; // 去重（權威租戶清單）
  }

  async recordsFor(tenant: string): Promise<{ licenses: LicenseRecord[]; incidents: IncidentRecord[] }> {
    if (!tenant) throw new Error("PaginatedTenantReader.recordsFor: tenant 不可為空");
    const enc = encodeURIComponent(tenant);
    // 兩個清單各自讀盡；任一失敗 → 整體拋（不回部分）。先各自完整取回再回傳，杜絕半套。
    const licensesRaw = await this.fetchAllPages<unknown>(`${this.base}/tenants/${enc}/licenses`);
    const incidentsRaw = await this.fetchAllPages<unknown>(`${this.base}/tenants/${enc}/incidents`);
    const licenses = licensesRaw.map((r, i) => this.asRecord<LicenseRecord>(r, tenant, "license", i));
    const incidents = incidentsRaw.map((r, i) => this.asRecord<IncidentRecord>(r, tenant, "incident", i));
    return { licenses, incidents };
  }

  // 逐頁跟 next 讀到底；任一頁非 2xx/逾時/格式不符 → 拋（fail-closed，絕不回部分）。
  private async fetchAllPages<T>(startUrl: string): Promise<T[]> {
    const items: T[] = [];
    let url: string | null = startUrl;
    let page = 0;
    while (url !== null) {
      if (++page > this.maxPages) throw new Error(`PaginatedTenantReader: 分頁數超過上限 ${this.maxPages}（游標可能成環）：${startUrl}`);
      const body = await this.fetchJson(url);
      if (typeof body !== "object" || body === null) throw new Error(`PaginatedTenantReader: 頁 body 非物件：${url}`);
      const b = body as Record<string, unknown>;
      if (!Array.isArray(b.items)) throw new Error(`PaginatedTenantReader: 頁缺 items 陣列：${url}`);
      items.push(...(b.items as T[]));
      // fail-closed（Codex Major B1）：next 必須【明確存在】且為 string|null。缺欄位(undefined)＝視為格式異常→拋，
      // 不當成「正常結尾」——否則截斷/壞回應（剛好沒 next）會被誤判完整、觸發 close-stale 誤關。
      if (!Object.hasOwn(b, "next")) throw new Error(`PaginatedTenantReader: 頁缺 next 欄位（需明確 string|null）：${url}`);
      const next = b.next;
      if (next === null) {
        url = null;
      } else if (typeof next === "string" && next !== "") {
        // next 必須為合法、與 base 同源的絕對 URL（防游標指向他站、相對/畸形 URL）。
        let nu: URL;
        try {
          nu = new URL(next);
        } catch {
          throw new Error(`PaginatedTenantReader: next 非合法絕對 URL：${next}`);
        }
        if (nu.origin !== this.origin) throw new Error(`PaginatedTenantReader: next 跨來源（${nu.origin} ≠ ${this.origin}）：${next}`);
        url = next;
      } else {
        throw new Error(`PaginatedTenantReader: next 型別不符（需 string|null）：${url}`);
      }
    }
    return items;
  }

  private async fetchJson(url: string): Promise<unknown> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      // redirect:"error"（Codex r2）：同源 next 若 302 轉到他 port/他站，fetch 預設會自動跟隨→跨來源仍收到請求、
      // 回部分資料卻「正常」完成。設為 error 使任何重導向直接變錯→fail-closed（游標必須是明確的同源絕對 URL）。
      const res = await this.fetchImpl(url, { signal: ac.signal, headers: { accept: "application/json" }, redirect: "error" });
      if (!res.ok) throw new Error(`PaginatedTenantReader: HTTP ${res.status} ${url}`);
      // 讀 body 也在逾時保護內；非 JSON → json() 自己拋。
      return await res.json();
    } catch (e) {
      // 逾時（abort）與其他錯誤統一轉可辨識錯誤；呼叫端 fail-closed。
      throw e instanceof Error ? new Error(`PaginatedTenantReader: fetch 失敗 ${url}: ${e.message}`) : new Error(`PaginatedTenantReader: fetch 失敗 ${url}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // 最小驗證：物件、tenant 自有字串且相符、id 自有非空字串。完整型別/語意驗證由 authoritativeTenantInput
  // ＋reconcileToStore 的逐筆重驗承擔（本讀取器只保證「讀盡＋基本形狀」，不假裝做完整 schema 驗證）。
  private asRecord<T>(raw: unknown, tenant: string, label: string, idx: number): T {
    if (typeof raw !== "object" || raw === null) throw new Error(`PaginatedTenantReader: ${label}[${idx}] 非物件`);
    const o = raw as Record<string, unknown>;
    if (o.tenant !== tenant) throw new Error(`PaginatedTenantReader: ${label}[${idx}] tenant=${String(o.tenant)} ≠ ${tenant}（讀取器不得跨租戶混入）`);
    if (typeof o.id !== "string" || o.id === "") throw new Error(`PaginatedTenantReader: ${label}[${idx}] 缺 id`);
    return raw as T;
  }
}
