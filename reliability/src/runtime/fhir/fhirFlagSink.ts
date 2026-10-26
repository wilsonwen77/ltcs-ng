import type { Flag } from "../../domain/scheduler/flags";

/**
 * 非同步告警儲存 port（跨 process 持久）。reliability 的 scheduler/reconciler 對這個 port
 * 寫入/對帳，具體實作由 FhirFlagSink（接 Lane-B 的 BFF /flags，投影到 FHIR Flag）承擔，
 * 取代原本的 InMemoryFlagStore（只在單 process 生命期有效）。
 *
 * 關鍵（與 Lane-B 契約對齊、見 backend/src/flags/flags.controller.ts）：
 *  - upsert：PUT /flags，idempotent；命中既有 dedupeKey→刷新內容但保留首見 createdAt。
 *  - resolve：POST /flags/resolve，active→inactive（對帳收斂關閉）。
 *  - snapshot：GET /flags，回「完整、權威、**單租戶**」active 快照；後端在快照不完整時 fail-closed
 *    回 503——本 adapter 於非 2xx 直接丟例外，呼叫端（reconciler）據此**中止**，絕不拿到部分快照
 *    去做 close-stale（否則誤關他租戶/漏抓的有效告警＝跨租戶安全事故）。
 *  - 租戶由 SMART token 於後端推導，故每個 FhirFlagSink 實例綁定「某一租戶的 token」＝天然 per-tenant。
 */
export interface AsyncFlagStore {
  /** 本 store 綁定的租戶＝**唯一真相**；reconcile 以此驗證 input 一致（Codex：防 token 與 input 錯配）。 */
  readonly tenant: string;
  /** 寫入/刷新一筆告警（idempotent by dedupeKey）。 */
  upsert(flag: Flag): Promise<{ created: boolean; id?: string }>;
  /** 關閉一筆告警（條件已解除）。回 true 表確有一筆 active→inactive。 */
  resolve(dedupeKey: string): Promise<boolean>;
  /** 本租戶「完整權威」active 告警快照（不完整會丟例外，不回部分）。 */
  snapshot(): Promise<Flag[]>;
}

export interface FhirFlagSinkOptions {
  /** BFF base URL，例如 http://127.0.0.1:3000。 */
  baseUrl: string;
  /** 本 sink 綁定的租戶（GET /flags 回的 tenant 必須等於此值，否則拒收＝防錯租戶內容）。 */
  tenant: string;
  /** 該租戶的 SMART Bearer token（租戶由後端從 token 推導）。 */
  token: string;
  /** 單一請求逾時毫秒（涵蓋到 body 讀完；防 BFF 卡住拖垮排程）。預設 5000。 */
  timeoutMs?: number;
  /** 注入 fetch（測試用）；預設全域 fetch。 */
  fetchImpl?: typeof fetch;
}

export class FhirFlagSink implements AsyncFlagStore {
  private readonly baseUrl: string;
  readonly tenant: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: FhirFlagSinkOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.tenant = opts.tenant;
    this.token = opts.token;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async req(method: string, path: string, body?: unknown): Promise<unknown> {
    const ctrl = new AbortController();
    // 計時器涵蓋「連線 + 送出 + 讀完 body」全程（Codex Major：原本只包到 headers，body 慢/不結束會 hang）。
    // abort 會同時中止 fetch 與 body stream 讀取 → res.text() 抛 AbortError → 落入 catch。
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const text = await res.text(); // 仍在 signal 控制下；逾時/中止會丟
      if (!res.ok) {
        throw new Error(`FhirFlagSink ${method} ${path} → HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      // 成功回應亦 fail-closed：malformed JSON 丟錯，絕不吞成 {} 當成功（Codex Major）。
      try {
        return text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`FhirFlagSink ${method} ${path} → malformed JSON (len=${text.length})`);
      }
    } catch (e) {
      // 連線/逾時/中止/格式錯誤一律往外丟，呼叫端中止（snapshot 失敗絕不當空集 → 不誤關）。
      throw e instanceof Error && e.message.startsWith("FhirFlagSink")
        ? e
        : new Error(`FhirFlagSink ${method} ${path} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async upsert(flag: Flag): Promise<{ created: boolean; id?: string }> {
    const r = (await this.req("PUT", "/flags", flag)) as { dedupeKey?: unknown; created?: unknown; id?: string };
    // 成功回應 schema 驗證（Codex Major）：2xx 但形狀錯（如空 {}）不得當成功——created 必為 boolean、
    // 回傳 dedupeKey 必須對應，否則＝未確認寫入 → 丟錯（避免 reconciler 誤報 upserted）。
    if (typeof r.created !== "boolean") {
      throw new Error(`FhirFlagSink PUT /flags: response missing boolean 'created'`);
    }
    // dedupeKey echo 為【必要】(Codex)：回傳必須正是本次請求的 key，否則無法確認寫入的是哪筆 → 丟。
    if (r.dedupeKey !== flag.dedupeKey) {
      throw new Error(`FhirFlagSink PUT /flags: response dedupeKey mismatch (got=${String(r.dedupeKey)}, expected=${flag.dedupeKey})`);
    }
    return { created: r.created, id: r.id };
  }

  async resolve(dedupeKey: string): Promise<boolean> {
    const r = (await this.req("POST", "/flags/resolve", { dedupeKey })) as { dedupeKey?: unknown; resolved?: unknown };
    if (typeof r.resolved !== "boolean") {
      throw new Error(`FhirFlagSink POST /flags/resolve: response missing boolean 'resolved'`);
    }
    if (r.dedupeKey !== dedupeKey) {
      throw new Error(`FhirFlagSink POST /flags/resolve: response dedupeKey mismatch (got=${String(r.dedupeKey)}, expected=${dedupeKey})`);
    }
    return r.resolved;
  }

  async snapshot(): Promise<Flag[]> {
    // 非 200（含後端 fail-closed 503 不完整快照）→ req 丟例外 → reconciler 中止，不做部分 close-stale。
    const r = (await this.req("GET", "/flags")) as { tenant?: string; complete?: boolean; flags?: Array<Partial<Flag>> };
    if (r.complete !== true || !Array.isArray(r.flags)) {
      throw new Error(`FhirFlagSink GET /flags: snapshot not marked complete; refusing partial set`);
    }
    // 驗租戶：回的 tenant 必須等於本 sink 綁定的租戶，否則＝錯租戶內容，拒收（Codex Major）。
    if (r.tenant !== this.tenant) {
      throw new Error(`FhirFlagSink GET /flags: tenant mismatch (got=${String(r.tenant)}, expected=${this.tenant})`);
    }
    // 每筆必須有 dedupeKey；缺則＝壞資料，fail-closed 丟錯（不靜默過濾，Codex Major）。
    // close-stale 只用 dedupeKey；其餘欄位給安全預設僅為滿足 Flag 型別。
    return r.flags.map((f, i) => {
      if (typeof f.dedupeKey !== "string" || f.dedupeKey.length === 0) {
        throw new Error(`FhirFlagSink GET /flags: entry[${i}] missing dedupeKey`);
      }
      return {
        dedupeKey: f.dedupeKey,
        subject: f.subject ?? "",
        code: f.code ?? "",
        severity: f.severity ?? "info",
        message: f.message ?? "",
        createdAt: typeof f.createdAt === "number" ? f.createdAt : 0,
        ...(f.data ? { data: f.data } : {}),
      };
    });
  }
}
