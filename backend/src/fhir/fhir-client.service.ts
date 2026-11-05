import { ForbiddenException, GoneException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { FhirUnavailableException } from '../common/authz-error';
import { FhirResource } from '../tenant/tenant-authz.service';
import { checkFhirUpstream } from '../config/fhir-upstream-guard';
import { FhirOutboundTokenService } from './outbound-token.service';

export interface FhirQuery {
  [key: string]: string | string[] | undefined;
}

/**
 * 下游 FHIR 存取介面；測試以假實作替換 (無需 HAPI)。
 * `partition` = HAPI 多租戶 partition 名(=租戶碼)；由 BFF 依 token 租戶注入路由，
 * 達成伺服器層租戶隔離(ADR-002)。空字串=DEFAULT partition。
 */
export interface IFhirClient {
  read(partition: string, resourceType: string, id: string, query?: FhirQuery): Promise<FhirResource>;
  search(partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource>;
  /**
   * 受控全量搜尋：逐頁追 `Bundle.link[relation=next]` 直到無下一頁，合併所有 match entries。
   * 聚合類需求（計數/加總）須取全量，單頁 search 會因 HAPI 預設分頁漏算且掩蓋跨頁跨租戶資料。
   * fail-closed：next 連結須與 FHIR base 同源；超過頁數上限或拿到非 Bundle → 擲錯（不得回部分當全量）。
   */
  searchAll(partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource>;
  history(partition: string, resourceType: string, id: string): Promise<FhirResource>;
  /**
   * Bulk Data $export → NDJSON。exportPath 為相對路徑 (不含 partition 前綴)：
   * `$export`(system) / `Patient/$export`(type) / `Group/<id>/$export`(group)。
   * HAPI 走 async kick-off→poll→download；回合併後的 NDJSON (BFF 再逐行 enforce)。
   */
  exportNdjson(partition: string, exportPath: string, query?: FhirQuery): Promise<string>;
  create(partition: string, resourceType: string, resource: FhirResource): Promise<FhirResource>;
  update(partition: string, resourceType: string, id: string, resource: FhirResource): Promise<FhirResource>;
  /**
   * 條件式建立 (FHIR `If-None-Exist`)：若已有符合 `ifNoneExist` 查詢的資源則「不重複建立」、回既有；
   * 否則建立新資源。HAPI 伺服器端原子執行 → 作為 idempotencyKey 下游去重的 exactly-once 基元。
   * 回 { resource, created }：created=true 表新建、false 表命中既有 (重放去重)。
   */
  conditionalCreate(
    partition: string,
    resourceType: string,
    resource: FhirResource,
    ifNoneExist: string,
  ): Promise<{ resource: FhirResource; created: boolean }>;
  /** 刪除資源 (HAPI 版本化軟刪除、可由 _history 復原)。租戶/病人歸屬由呼叫端讀先 enforce。 */
  delete(partition: string, resourceType: string, id: string): Promise<void>;
  /**
   * FHIR transaction Bundle：HAPI 伺服器端「原子」處理——全成功或整體回滾(不留半套)，
   * 且 entry 間 urn:uuid 參照自動解析為真實 id。用於 /intake/case 一次交易開案。回 transaction-response Bundle。
   */
  transaction(partition: string, bundle: FhirResource): Promise<FhirResource>;
}

export const FHIR_CLIENT = 'FHIR_CLIENT';

/**
 * HAPI FHIR 代理用戶端。
 * - base URL 設定化 (FHIR_BASE_URL)。
 * - PoC 期間 HAPI 可能未起：逾時/連線失敗 → FhirUnavailableException (503)，不讓例外外漏堆疊。
 * - 使用 Node 內建 fetch (Node >= 18)，不額外引 axios。
 */
@Injectable()
export class HapiFhirClient implements IFhirClient {
  private readonly logger = new Logger(HapiFhirClient.name);
  private verified = false;
  // S4 A-prime：per-tenant 出站 token 供應者。欄位初始化(this.config 於參數屬性賦值後已就緒)，
  // 不作為 Nest 建構子注入參數 → useClass 不變、既有測試 (new HapiFhirClient(config)) 不受影響。
  private readonly tokenProvider: FhirOutboundTokenService;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.tokenProvider = new FhirOutboundTokenService(this.config);
  }

  /**
   * 帶出站認證的 fetch：依租戶取 Bearer token(未啟用則不帶)，附於 Authorization。
   * token 過期/被撤回 401 → invalidate 後重取一次重試 (per-tenant)。
   */
  private async authedFetch(partition: string, url: string, init: RequestInit): Promise<Response> {
    const withAuth = (t: string | null): RequestInit =>
      t ? { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${t}` } } : init;
    const token = await this.tokenProvider.getToken(partition);
    // 🔴 Major (Codex S4)：僅對「與 FHIR base 同源」的 URL 帶 Bearer，杜絕 token 洩漏到非 HAPI 端點
    // (Bulk Data poll/download 可能回外部/presigned URL；對這類 URL 絕不附 Authorization)。
    const attach = !!token && this.sameOriginAsBase(url);
    let res = await this.fetchWithTimeout(url, attach ? withAuth(token) : init);
    if (res.status === 401 && attach) {
      this.tokenProvider.invalidate(partition);
      const fresh = await this.tokenProvider.getToken(partition);
      res = await this.fetchWithTimeout(url, fresh && this.sameOriginAsBase(url) ? withAuth(fresh) : init);
    }
    // 🔴 (Codex S4 + 整合回歸)：上游 401=「我方出站認證失敗」→ fail-closed 503(backend 問題，非客端)。
    // 403「授權拒絕」不在此轉 503——交由 parseResource 映成乾淨客端 403(跨租戶/scope)，不誤報成 5xx。
    // 任一情況都絕不把錯誤 body 當成功資料往下送 (parseResource 狀態優先映射)。
    if (res.status === 401) {
      throw new FhirUnavailableException('upstream auth failed 401 (outbound token rejected)');
    }
    return res;
  }

  /** URL 是否與設定的 FHIR base 同源 (協定+host+port)；解析失敗視為非同源(不帶 token)。 */
  private sameOriginAsBase(url: string): boolean {
    try {
      return new URL(url).origin === new URL(this.config.fhir.baseUrl).origin;
    } catch {
      return false;
    }
  }

  /**
   * 🔴 Major (Codex S4)：統一解析上游回應為 FHIR 資源。
   * 非 2xx 或回 OperationOutcome(錯誤) → fail-closed 擲錯，絕不把錯誤/錯誤物件當成功資源回傳。
   */
  private async parseResource(res: Response): Promise<FhirResource> {
    // 🔴 (Lane-p0/整合回歸)：狀態「優先映射」(不依賴 body 是否可解析)——跨租戶/查無絕不映成 5xx：
    //   403「授權拒絕」(跨租戶/scope) → 乾淨客端 403(ForbiddenException)。
    //   404「查無」→ 乾淨 404(NotFoundException)；租戶隔離下他租戶資源對本租戶即查無，不洩漏存在性。
    //   其餘非 2xx → 503(上游異常)。
    if (res.status === 403) {
      throw new ForbiddenException('forbidden by upstream (cross-tenant/scope)');
    }
    if (res.status === 404) {
      throw new NotFoundException('resource not found');
    }
    // 🔴 (整合回歸)：410 Gone(HAPI 版本化軟刪後讀取)→ 乾淨 410(已刪語意)，不得誤映成 5xx。
    if (res.status === 410) {
      throw new GoneException('resource deleted (gone)');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new FhirUnavailableException(`upstream status ${res.status}`);
    }
    const text = await res.text();
    let body: { resourceType?: string };
    try {
      body = JSON.parse(text);
    } catch {
      throw new FhirUnavailableException('non-JSON upstream response');
    }
    // 2xx 但 body 為 OperationOutcome(錯誤/告警) → 不得當成功資源。
    if (body?.resourceType === 'OperationOutcome') {
      throw new FhirUnavailableException('upstream returned OperationOutcome (not a success resource)');
    }
    return body as FhirResource;
  }

  /**
   * 🔴 Critical (Codex)：封鎖流量直到「確認上游是 FHIR server」。
   * 杜絕 TOCTOU——啟動時上游未起只警告，之後若上游其實是 member-local(非 FHIR)，仍可能誤送。
   * 每次操作前一次性驗證 /metadata：確認 FHIR → 快取放行；連得到非 FHIR 或連不到 → 503，不送真操作。
   * (未驗證不快取 → 下次操作重試。)
   */
  private async ensureVerified(): Promise<void> {
    if (this.verified) return;
    const check = await checkFhirUpstream(this.config.fhir.baseUrl);
    if (check.ok) {
      this.verified = true;
      return;
    }
    throw new FhirUnavailableException(`upstream not verified as FHIR (refusing to proxy): ${check.reason}`);
  }

  /** partition 路徑前綴：非空則 `/<partition>`，空則 DEFAULT(無前綴)。 */
  private pfx(partition: string): string {
    return partition ? `/${encodeURIComponent(partition)}` : '';
  }

  async read(partition: string, resourceType: string, id: string, query?: FhirQuery): Promise<FhirResource> {
    return this.get(partition, `${this.pfx(partition)}/${resourceType}/${id}`, query);
  }

  async search(partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource> {
    // 🔴 讀寫一致性(read-your-writes)：HAPI 預設 reuse_cached_search_results_millis(60s)，
    //   相同查詢字串會回「快取的舊結果」，看不到本租戶剛寫入的資源。對清單/餘額/衝突檢查這類
    //   「寫後立即讀自己」路徑會造成真錯誤(如進貨後立即出貨被誤判庫存不足、剛建預約衝突漏檢、
    //   前台一次輸入後清單看不到)。搜尋一律帶 Cache-Control: no-cache 讓 HAPI 重算、讀到最新。
    //   (read-by-id 不經此快取，維持原樣。)
    return this.get(partition, `${this.pfx(partition)}/${resourceType}`, query, { 'Cache-Control': 'no-cache' });
  }

  async searchAll(partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource> {
    const MAX_PAGES = 200; // 迴圈/惡意 next 防護；200 頁 × 預設頁量已遠超本系統規模
    const first = await this.search(partition, resourceType, query);
    this.assertSearchset(first);
    const firstTotal = this.bundleTotal(first); // 首頁聲明的 match 總數（若有）→ 供完整性驗證
    const entries = this.bundleEntries(first);
    const seen = new Set<string>();
    let next = this.nextLink(first);
    let pages = 1;
    while (next) {
      if (pages >= MAX_PAGES) throw new FhirUnavailableException('searchAll: exceeded max pages (possible loop)');
      if (seen.has(next)) throw new FhirUnavailableException('searchAll: cyclic next link');
      seen.add(next);
      // 🔴 next 為 HAPI 回傳的完整 URL：須與 FHIR base 同源＋落在 base 路徑下（見 isUnderFhirBase），
      //   否則可能跟隨同 host 的其他路徑並把本租戶 Bearer token 外洩過去。
      if (!this.isUnderFhirBase(next, partition)) {
        throw new FhirUnavailableException('searchAll: next link is not under this tenant FHIR base path');
      }
      const res = await this.authedFetch(partition, next, { headers: { Accept: 'application/fhir+json' } });
      const page = await this.parseResource(res);
      this.assertSearchset(page);
      entries.push(...this.bundleEntries(page));
      next = this.nextLink(page);
      pages++;
    }
    // 🔴 完整性：若首頁聲明 total，合併後的 match 筆數須相符；矛盾＝分頁不完整/壞回應 → fail-closed。
    if (firstTotal !== null) {
      const matchCount = entries.filter((e) => {
        const mode = (e as { search?: { mode?: unknown } }).search?.mode;
        return mode === undefined || mode === 'match';
      }).length;
      if (matchCount !== firstTotal) {
        throw new FhirUnavailableException(`searchAll: collected match ${matchCount} != declared total ${firstTotal}`);
      }
    }
    return { resourceType: 'Bundle', type: 'searchset', total: entries.length, entry: entries } as unknown as FhirResource;
  }

  /** 嚴驗 FHIR searchset Bundle：resourceType=Bundle、type=searchset、entry 為陣列或缺。否則 fail-closed。 */
  private assertSearchset(b: FhirResource): void {
    const bundle = b as { resourceType?: unknown; type?: unknown; entry?: unknown };
    if (bundle?.resourceType !== 'Bundle') throw new FhirUnavailableException('searchAll: upstream is not a Bundle');
    if (bundle.type !== 'searchset') throw new FhirUnavailableException(`searchAll: Bundle.type is not searchset (${String(bundle.type)})`);
    if (bundle.entry !== undefined && !Array.isArray(bundle.entry)) {
      throw new FhirUnavailableException('searchAll: Bundle.entry is present but not an array');
    }
  }

  /**
   * 取 searchset 的 total：缺省回 null（searchset total 可合法缺省）；但「存在但形狀非法」
   * （非有限數字，如字串 "5"、NaN）→ fail-closed 擲錯，不得當成未提供而跳過完整性檢查。
   */
  private bundleTotal(bundle: FhirResource): number | null {
    const t = (bundle as { total?: unknown }).total;
    if (t === undefined) return null; // 合法缺省
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || !Number.isInteger(t)) {
      throw new FhirUnavailableException(`searchAll: Bundle.total present but malformed (${String(t)})`);
    }
    return t;
  }

  /**
   * next 連結是否「安全地落在 FHIR base 路徑下」：同源、無內嵌帳密，且 pathname 為
   * base 路徑本身或其子路徑。
   * 🔴 注意：HAPI 的分頁 next 連結是 base 層 `/<base>?_getpages=<token>` 形式（不帶 partition
   *   路徑段），partition 由 _getpages token 內部綁定，故此處不要求 partition 前綴（要求會擋掉
   *   合法分頁）。跨 partition/跨租戶安全由 HAPI 的 partition 綁定＋BFF 逐物件 enforce（C-01）雙重把關。
   *   仍杜絕同 host 的其他路徑（如 /not-fhir/...）與 token 外洩。
   * `partition` 目前僅保留於簽章以利未來收緊；本實作以 base 路徑為界。
   */
  private isUnderFhirBase(url: string, _partition: string): boolean {
    try {
      const u = new URL(url);
      if (u.username !== '' || u.password !== '') return false; // 拒內嵌帳密
      const base = new URL(this.config.fhir.baseUrl);
      if (u.origin !== base.origin) return false;
      const basePath = base.pathname.replace(/\/$/, ''); // 例：/fhir
      return u.pathname === basePath || u.pathname.startsWith(basePath + '/');
    } catch {
      return false;
    }
  }

  private bundleEntries(bundle: FhirResource): Array<{ resource?: FhirResource }> {
    const e = (bundle as { entry?: Array<{ resource?: FhirResource }> }).entry;
    return Array.isArray(e) ? e : [];
  }

  /**
   * 取 Bundle.link 中 relation=next 的 url；無 link 或無 next → undefined（合法「無下一頁」）。
   * 🔴 但「link 存在但形狀非法」（非陣列，如字串 "broken"）或「找到 next 但 url 非合法非空字串」
   *   → fail-closed 擲錯，不得當成「沒有下一頁」而靜默回部分資料。
   */
  private nextLink(bundle: FhirResource): string | undefined {
    const links = (bundle as { link?: unknown }).link;
    if (links === undefined) return undefined; // 合法：無 link
    if (!Array.isArray(links)) {
      throw new FhirUnavailableException('searchAll: Bundle.link present but not an array');
    }
    for (const l of links as Array<{ relation?: unknown; url?: unknown }>) {
      if (l?.relation === 'next') {
        if (typeof l.url !== 'string' || l.url === '') {
          throw new FhirUnavailableException('searchAll: next link present but url is missing/invalid');
        }
        return l.url;
      }
    }
    return undefined;
  }

  async history(partition: string, resourceType: string, id: string): Promise<FhirResource> {
    return this.get(partition, `${this.pfx(partition)}/${resourceType}/${id}/_history`);
  }

  async exportNdjson(partition: string, exportPath: string, query?: FhirQuery): Promise<string> {
    await this.ensureVerified();
    // kick-off：FHIR Bulk Data 非同步匯出 (Prefer: respond-async → 202 + Content-Location 輪詢 URL)。
    const kickUrl = this.buildUrl(`${this.pfx(partition)}${exportPath.startsWith('/') ? '' : '/'}${exportPath}`, query);
    const kick = await this.authedFetch(partition, kickUrl, {
      headers: { Accept: 'application/fhir+json', Prefer: 'respond-async' },
    });
    // 相容同步伺服器：若直接回 NDJSON (200)，直接用。
    const ct = kick.headers.get('content-type') ?? '';
    if (kick.status === 200 && ct.includes('ndjson')) return kick.text();
    if (kick.status !== 202) {
      throw new FhirUnavailableException(`$export kickoff unexpected status ${kick.status}`);
    }
    const pollUrl = kick.headers.get('content-location');
    if (!pollUrl) throw new FhirUnavailableException('$export kickoff missing Content-Location');
    // poll → manifest → download outputs → 合併 NDJSON。
    const manifest = await this.pollExport(partition, pollUrl);
    const outputs = manifest.output; // pollExport 已保證為陣列 (空陣列=真的零資源，合法)
    let ndjson = '';
    for (const o of outputs) {
      // 🔴 Major (Codex r2)：manifest 聲稱有 output 項卻缺 url=壞 manifest，
      // 不得靜默跳過偽裝成「空白成功」(會把失敗的匯出當無資料)。一律丟錯。
      if (!o?.url) {
        throw new FhirUnavailableException('$export manifest output item missing url');
      }
      const dl = await this.authedFetch(partition, o.url, { headers: { Accept: 'application/fhir+ndjson' } });
      // 🔴 Major：下載須 200；非 200 或回 OperationOutcome/錯誤 → 丟錯，不得把錯誤當資料外送。
      if (dl.status !== 200) {
        throw new FhirUnavailableException(`$export download unexpected status ${dl.status}`);
      }
      const dct = dl.headers.get('content-type') ?? '';
      const part0 = await dl.text();
      if (!dct.includes('ndjson') && /"resourceType"\s*:\s*"OperationOutcome"/.test(part0)) {
        throw new FhirUnavailableException('$export download returned OperationOutcome (not NDJSON)');
      }
      let part = part0;
      if (part !== '' && !part.endsWith('\n')) part += '\n';
      ndjson += part;
    }
    return ndjson;
  }

  /**
   * 輪詢 Bulk Data status：202=進行中(退避重試)；200=完成且 manifest 須含 output[] 陣列(非 OperationOutcome)；
   * 其餘=錯誤。逾時 fail-closed。退避：500ms 遞增、上限 4s。
   */
  private async pollExport(partition: string, pollUrl: string): Promise<{ output: Array<{ type?: string; url?: string }> }> {
    const maxTries = 30;
    for (let i = 0; i < maxTries; i++) {
      const res = await this.authedFetch(partition, pollUrl, { headers: { Accept: 'application/fhir+json' } });
      if (res.status === 200) {
        let manifest: { resourceType?: string; output?: Array<{ type?: string; url?: string }> };
        try {
          manifest = JSON.parse(await res.text());
        } catch {
          throw new FhirUnavailableException('$export manifest non-JSON');
        }
        // 🔴 Major：200 但 OperationOutcome(錯誤) 或無 output[] → 不得當「空白成功」，一律丟錯。
        if (manifest?.resourceType === 'OperationOutcome') {
          throw new FhirUnavailableException('$export completed with OperationOutcome (failed)');
        }
        if (!Array.isArray(manifest.output)) {
          throw new FhirUnavailableException('$export manifest missing output[]');
        }
        return { output: manifest.output };
      }
      if (res.status === 202) {
        await new Promise((r) => setTimeout(r, Math.min(500 * (i + 1), 4000))); // 遞增退避
        continue;
      }
      throw new FhirUnavailableException(`$export poll unexpected status ${res.status}`);
    }
    throw new FhirUnavailableException('$export poll timeout');
  }

  async create(partition: string, resourceType: string, resource: FhirResource): Promise<FhirResource> {
    return this.send(partition, 'POST', `${this.pfx(partition)}/${resourceType}`, resource);
  }

  async update(partition: string, resourceType: string, id: string, resource: FhirResource): Promise<FhirResource> {
    return this.send(partition, 'PUT', `${this.pfx(partition)}/${resourceType}/${id}`, resource);
  }

  async conditionalCreate(
    partition: string,
    resourceType: string,
    resource: FhirResource,
    ifNoneExist: string,
  ): Promise<{ resource: FhirResource; created: boolean }> {
    await this.ensureVerified();
    const url = this.buildUrl(`${this.pfx(partition)}/${resourceType}`);
    const res = await this.authedFetch(partition, url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/fhir+json',
        Accept: 'application/fhir+json',
        'If-None-Exist': ifNoneExist, // HAPI：命中則不建、回既有 (200)；未命中則建 (201)。原子。
      },
      body: JSON.stringify(resource),
    });
    // 🔴 僅 201(新建)/200(命中既有去重) 視為成功；其餘(含 412 多筆命中、4xx) → 丟錯，不得當 created:false 遮蔽。
    if (res.status !== 200 && res.status !== 201) {
      throw new FhirUnavailableException(`conditional-create unexpected status ${res.status}`);
    }
    const text = await res.text();
    let parsed: { resourceType?: string };
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new FhirUnavailableException('non-JSON upstream response');
    }
    // 🔴 Major (Codex S4 r2)：即使 200/201，若 body 為 OperationOutcome(錯誤/告警) → 不得當成功建立的資源。
    if (parsed?.resourceType === 'OperationOutcome') {
      throw new FhirUnavailableException('conditional-create returned OperationOutcome (not a resource)');
    }
    return { resource: parsed as FhirResource, created: res.status === 201 };
  }

  async transaction(partition: string, bundle: FhirResource): Promise<FhirResource> {
    await this.ensureVerified();
    // HAPI transaction endpoint = partition base (POST Bundle(type=transaction))。原子 + urn:uuid 解析。
    const url = this.buildUrl(`${this.pfx(partition)}`);
    const res = await this.authedFetch(partition, url, {
      method: 'POST',
      // 🔴 Major(Codex)：要求 return=representation，確保回應含完整資源(非僅 location)，供出口 enforce 逐物件複驗。
      headers: {
        'Content-Type': 'application/fhir+json',
        Accept: 'application/fhir+json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify(bundle),
    });
    // 成功 → transaction-response Bundle；交易失敗(HAPI 已回滾)→非 2xx/OperationOutcome → parseResource 擲錯(不當成功)。
    return this.parseResource(res);
  }

  async delete(partition: string, resourceType: string, id: string): Promise<void> {
    await this.ensureVerified();
    const url = this.buildUrl(`${this.pfx(partition)}/${resourceType}/${id}`);
    const res = await this.authedFetch(partition, url, {
      method: 'DELETE',
      headers: { Accept: 'application/fhir+json' },
    });
    // HAPI delete：200(回 OperationOutcome)/204(no content) 成功；410 Gone=資源已刪(冪等，刪除目標已達成)亦視為成功。
    // 其餘非 2xx → 503。(authedFetch 已對 401 fail-closed；跨租戶/跨病人由 controller 讀先 enforce 擋在此之前。)
    if (res.status !== 200 && res.status !== 204 && res.status !== 410) {
      throw new FhirUnavailableException(`delete unexpected status ${res.status}`);
    }
  }

  private async send(partition: string, method: 'POST' | 'PUT', path: string, body: FhirResource): Promise<FhirResource> {
    await this.ensureVerified();
    const url = this.buildUrl(path);
    const res = await this.authedFetch(partition, url, {
      method,
      headers: { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' },
      body: JSON.stringify(body),
    });
    return this.parseResource(res);
  }

  private async get(partition: string, path: string, query?: FhirQuery, extraHeaders?: Record<string, string>): Promise<FhirResource> {
    await this.ensureVerified();
    const url = this.buildUrl(path, query);
    const res = await this.authedFetch(partition, url, {
      headers: { Accept: 'application/fhir+json', ...(extraHeaders ?? {}) },
    });
    return this.parseResource(res);
  }

  private buildUrl(path: string, query?: FhirQuery): string {
    const base = this.config.fhir.baseUrl.replace(/\/$/, '');
    const url = new URL(base + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, item));
        else url.searchParams.append(k, v);
      }
    }
    return url.toString();
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.fhir.timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (!res.ok && res.status >= 500) {
        throw new FhirUnavailableException(`upstream ${res.status}`);
      }
      return res;
    } catch (e) {
      if (e instanceof FhirUnavailableException) throw e;
      // 連線被拒 / 逾時 / DNS 失敗 → 優雅降級 (PoC HAPI 未起)
      this.logger.warn(`FHIR upstream unreachable: ${(e as Error).message}`);
      throw new FhirUnavailableException((e as Error).name);
    } finally {
      clearTimeout(timer);
    }
  }
}
