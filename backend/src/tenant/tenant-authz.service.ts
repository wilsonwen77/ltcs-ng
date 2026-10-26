import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';

/**
 * 🔴 C-01 修正：租戶「伺服器端逐物件」授權。
 *
 * 不靠 FHIR compartment / Organization 階層 (R4 無 Organization compartment、
 * SMART tenant 只是 launch context)。改為：BFF 對每一個回傳的 FHIR 物件，
 * 從 meta.security tag 取其租戶，與 token 的租戶逐一比對；任一不符或未標 → 403。
 *
 * 覆蓋 read / search / _include / _revinclude / history / Bundle / $export。
 * fail-closed：資源若未帶租戶 tag，無法證明歸屬 → 一律拒絕 (UNTAGGED_RESOURCE)。
 */
@Injectable()
export class TenantAuthzService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** 取資源 meta.security 上「所有不重複」的租戶碼 (Major-1 修正：不可只取第一個)。 */
  tenantCodes(resource: FhirResource | undefined | null): string[] {
    if (!resource || typeof resource !== 'object') return [];
    const tags = resource.meta?.security;
    if (!Array.isArray(tags)) return [];
    const codes = tags
      .filter((t) => t?.system === this.config.tenant.securitySystem)
      .map((t) => t?.code)
      .filter((c): c is string => typeof c === 'string');
    return [...new Set(codes)];
  }

  /** 相容舊呼叫：單一明確租戶才回傳，0 或多個皆回 undefined。 */
  extractTenant(resource: FhirResource | undefined | null): string | undefined {
    const codes = this.tenantCodes(resource);
    return codes.length === 1 ? codes[0] : undefined;
  }

  /**
   * 檢查單一資源是否屬於 tenant；未標/多標/不符 → 丟 403 (fail-closed)。
   * Major-1 修正：含 A+B 雙標籤時不得因「命中 A」而放行 → 多租戶標籤一律拒 (AMBIGUOUS)。
   */
  assertResource(resource: FhirResource, tenant: string): void {
    const codes = this.tenantCodes(resource);
    const where = `${resource.resourceType ?? 'Resource'}/${resource.id ?? '?'}`;
    if (codes.length === 0) {
      throw new AuthzForbiddenException(AuthzCode.UNTAGGED_RESOURCE, `${where} has no tenant tag`);
    }
    if (codes.length > 1) {
      throw new AuthzForbiddenException(
        AuthzCode.AMBIGUOUS_TENANT,
        `${where} has multiple tenant tags [${codes.join(',')}]`,
      );
    }
    if (codes[0] !== tenant) {
      throw new AuthzForbiddenException(
        AuthzCode.CROSS_TENANT,
        `${where} belongs to ${codes[0]}, caller=${tenant}`,
      );
    }
  }

  /**
   * 對任意 FHIR 回應強制租戶授權並回傳同一物件 (通過時)。
   * - 單一資源：直接檢查。
   * - Bundle (searchset/history/transaction-response/collection)：逐 entry.resource 檢查，
   *   含 _include/_revinclude 帶進來的資源 (search.mode=include) 一視同仁。
   * - OperationOutcome：放行 (非病患資料)。
   * 任一物件跨租戶或未標 → 丟 403，整個回應不得外送 (fail-closed)。
   */
  enforce(payload: FhirResource, tenant: string): FhirResource {
    this.enforceNode(payload, tenant);
    return payload;
  }

  /** 遞迴逐物件檢查 (Major-1 修正：巢狀 Bundle 內的 Bundle 也要往下走，不得只走一層)。 */
  private enforceNode(payload: FhirResource, tenant: string): void {
    if (!payload || typeof payload !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'unparseable FHIR payload');
    }
    const type = payload.resourceType;
    if (type === 'OperationOutcome') {
      // 修正(Codex 複審)：OperationOutcome 若帶他租戶標籤(diagnostics 可能含他租戶資料)→拒；
      // 無標(一般錯誤回應)→放行。
      const c = this.tenantCodes(payload);
      if (c.length > 0 && c.some((x) => x !== tenant)) {
        throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, `OperationOutcome tagged ${c.join(',')}, caller=${tenant}`);
      }
      return;
    }
    if (type === 'Bundle') {
      // 🔴 修正(Codex 模組審)：頂層/巢狀 Bundle 若本身帶租戶標籤(持久化 Bundle)也要檢查，
      // 不得因只看 entry 而讓「B 標籤的空 Bundle」直接放行。
      const codes = this.tenantCodes(payload);
      if (codes.length > 1) {
        throw new AuthzForbiddenException(AuthzCode.AMBIGUOUS_TENANT, `Bundle/${payload.id ?? '?'} multiple tenant tags`);
      }
      if (codes.length === 1 && codes[0] !== tenant) {
        throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, `Bundle/${payload.id ?? '?'} belongs to ${codes[0]}, caller=${tenant}`);
      }
      const entries = Array.isArray(payload.entry) ? payload.entry : [];
      for (const entry of entries) {
        if (entry?.resource) this.enforceNode(entry.resource, tenant); // 遞迴：處理巢狀 Bundle
        // 修正(Codex 複審)：entry.response.outcome 也可能夾帶他租戶 OperationOutcome。
        const outcome = (entry as { response?: { outcome?: FhirResource } })?.response?.outcome;
        if (outcome && typeof outcome === 'object') this.enforceNode(outcome, tenant);
      }
      return;
    }
    this.assertResource(payload, tenant);
  }

  // ---- 🔴 Critical-2 修正：patient-level scope 必須綁定 launch patient ----

  /**
   * 收集資源內「所有」Patient 參照 (遞迴掃 reference)。
   * 🔴 修正(Codex 模組審)：不可只看 subject/patient/beneficiary；
   * performer/author/recorder/actor 等任何 `Patient/x` 參照都要納入，
   * 否則他人病患可經這些欄位洩漏(含 display 全名)。
   */
  /**
   * 把各種參照形式正規化為 `Patient/<id>`：相對、絕對URL、含 /_history/ 版本皆可。
   * 🔴 Critical(Codex b5)：取「最後一個」Patient/<id> 段——杜絕 `.../Patient/launch/Patient/other`
   * 以前段偽裝 launch 繞過(FHIR 參照的目標資源為尾段 Type/id)。
   */
  private normalizePatientRef(ref: string): string | null {
    const stripped = ref.replace(/\/_history\/[^/?#]+$/, '');
    const matches = [...stripped.matchAll(/(?:^|\/)Patient\/([^/?#]+)/g)];
    if (matches.length === 0) return null;
    return `Patient/${matches[matches.length - 1][1]}`;
  }

  /** 無法把病人連結釘到具體 Patient/<id> 時的哨兵：永不等於任一 launch patient → 逼 fail-closed 拒。 */
  private readonly UNVERIFIABLE_PATIENT = 'Patient/\u0000unverifiable';

  /** patient-scope 主體欄位綁定(遞迴)：任一 subject/patient/beneficiary/for 物件須為 literal Patient/launch。 */
  private readonly SUBJECT_FIELDS = ['subject', 'patient', 'beneficiary', 'for'];
  private assertSubjectBound(node: unknown, target: string, where: string): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => this.assertSubjectBound(n, target, where));
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const fld of this.SUBJECT_FIELDS) {
      if (!(fld in obj)) continue;
      const v = obj[fld];
      // 🔴 Critical(Codex b6)：主體欄位若「存在」，須綁 launch。支援單一 Reference 與 Reference 陣列
      // (FHIR 如 Contract.subject 為 0..*)；每項須 literal Patient/launch。空陣列/null/字串/非 Reference
      // /任一項非 launch → fail-closed(存在卻無法證明綁本人)。
      const items = Array.isArray(v) ? v : [v];
      const bad = (): never => {
        throw new AuthzForbiddenException(
          AuthzCode.CROSS_PATIENT,
          `${where} subject field '${fld}' not bound to launch ${target} (patient-scope 主體須綁本人)`,
        );
      };
      if (items.length === 0) bad(); // 存在但空 → 無法綁定
      for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) bad();
        const ref = (item as Record<string, unknown>).reference;
        const norm = typeof ref === 'string' ? this.normalizePatientRef(ref) : null;
        if (norm !== target) bad();
      }
    }
    for (const v of Object.values(obj)) this.assertSubjectBound(v, target, where);
  }

  private patientRefs(resource: FhirResource): string[] {
    const refs = new Set<string>();
    // 🔴 Critical(Codex b5)：FHIR R4 Reference 可用 `type+identifier` 無 literal reference，
    // 且 contained Patient / `#id` 參照亦為合法病人連結。只掃 literal `reference` 會漏網，
    // 讓 patient-scope token 夾帶他病人 → 跨病人授權繞過。改為「涵蓋所有病人連結，無法釘到
    // 具體 id 者一律 fail-closed(哨兵→視為外病人拒)」。
    const walk = (node: unknown, isRoot: boolean): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((n) => walk(n, false));
        return;
      }
      const obj = node as Record<string, unknown>;
      // Patient 資源本體：頂層以其 id 綁定；巢狀(contained)=獨立病人、無法證明=launch → 哨兵。
      if (obj.resourceType === 'Patient') {
        if (isRoot && typeof obj.id === 'string') refs.add(`Patient/${obj.id}`);
        else refs.add(this.UNVERIFIABLE_PATIENT);
      }
      // Reference 指向 Patient：literal `Patient/<id>`(含絕對/版本，取末段) 可釘；
      // `type:Patient` 任意形(含 display-only/identifier-only)無法正規化 literal → 哨兵(fail-closed)。
      const literal = typeof obj.reference === 'string' ? this.normalizePatientRef(obj.reference) : null;
      if (literal) refs.add(literal);
      else if (obj.type === 'Patient') refs.add(this.UNVERIFIABLE_PATIENT);
      // 🔴 Critical(Codex b5)：`urn:` 參照(交易內部)在 patient-scope 寫入無法靜態解析型別——
      // 可能指向他病人(Bundle fullUrl 解析)。patient-scope 非交易情境不應出現 urn → fail-closed 哨兵。
      else if (typeof obj.reference === 'string' && obj.reference.startsWith('urn:')) refs.add(this.UNVERIFIABLE_PATIENT);
      for (const [k, v] of Object.entries(obj)) {
        // 🔴 政策裁定(控制中心 2026-10-24)：link 不橋接 patient-scope——每個病人視為獨立 scope，
        // patient-scope 下寫到 Patient.link.other 連到的別病人一律拒(不採信請求自稱「同一人」)。
        // 故不再略過 link：其 other.reference 納入 patient-scope 比對 → 指他病人即 CROSS_PATIENT。
        if (k === 'reference') continue; // 已於上處理
        walk(v, false);
      }
    };
    walk(resource, true);
    return [...refs];
  }

  /**
   * 對 patient-level token 強制：回應中每個病患相關資源必須屬於 launchPatient。
   * fail-closed：查不到病人關聯(無法證明歸屬) → 一律拒。遞迴處理 Bundle。
   */
  enforcePatientScope(payload: FhirResource, launchPatient: string): FhirResource {
    this.enforcePatientNode(payload, launchPatient);
    return payload;
  }

  private enforcePatientNode(payload: FhirResource, launchPatient: string): void {
    if (!payload || typeof payload !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_PATIENT, 'unparseable FHIR payload');
    }
    const type = payload.resourceType;
    const target = `Patient/${launchPatient}`;
    if (type === 'OperationOutcome') {
      // 🔴 Critical(Codex b6)：OperationOutcome(錯誤回應)本身可無病人連結(不套 UNBOUNDED)，
      // 但 DomainResource 合法具 contained 0..*——仍須擋「夾帶」(contained/references 的他病人主體)，
      // 杜絕以 OperationOutcome 當外殼繞過整個 patient-scope 檢查。
      this.assertSubjectBound(payload, target, 'OperationOutcome');
      const ooForeign = this.patientRefs(payload).filter((r) => r !== target);
      if (ooForeign.length > 0) {
        throw new AuthzForbiddenException(
          AuthzCode.CROSS_PATIENT,
          `OperationOutcome references foreign patient(s) [${ooForeign.join(',')}], launch=${target}`,
        );
      }
      return;
    }
    if (type === 'Bundle') {
      const entries = Array.isArray(payload.entry) ? payload.entry : [];
      for (const entry of entries) {
        if (entry?.resource) this.enforcePatientNode(entry.resource, launchPatient);
      }
      // 🔴 Critical(Codex b5)：Bundle「外層」(signature.who / extension.valueReference 等)亦可夾帶他病人——
      // 掃描去除 entry 後的外層，任一外病人參照→拒(外層不要求 presence，只擋 foreign)。
      const outer = { ...(payload as Record<string, unknown>) };
      delete outer.entry;
      const outerForeign = this.patientRefs(outer as FhirResource).filter((r) => r !== target);
      if (outerForeign.length > 0) {
        throw new AuthzForbiddenException(
          AuthzCode.CROSS_PATIENT,
          `Bundle outer references foreign patient(s) [${outerForeign.join(',')}], launch=${target}`,
        );
      }
      return;
    }
    const where = `${payload.resourceType ?? 'Resource'}/${payload.id ?? '?'}`;
    // 🔴 Critical(Codex b6)：patient-scope 必須「主體欄位」本身綁 launch patient——
    // 杜絕 subject=Group/他人、再以他處 Patient/launch 誘餌滿足「含 launch」檢查的繞過。
    // 遞迴涵蓋巢狀/contained 資源的主體欄位(非僅頂層)。主體欄位若存在，須為 literal Patient/launch;
    // 非 Patient(Group 等)/他病人/無 literal(logical) → 拒。(精確「哪個欄位是主體」之型別語意屬型別驅動線。)
    this.assertSubjectBound(payload, target, where);
    const refs = this.patientRefs(payload);
    if (refs.length === 0) {
      // 無法證明屬於 launch patient → fail-closed
      throw new AuthzForbiddenException(
        AuthzCode.PATIENT_SCOPE_UNBOUNDED,
        `${where} has no patient linkage to bind patient-scope`,
      );
    }
    // 任一 Patient 參照 ≠ launch patient → 拒 (含 performer/author 等欄位夾帶他人)。
    const foreign = refs.filter((r) => r !== target);
    if (foreign.length > 0) {
      throw new AuthzForbiddenException(
        AuthzCode.CROSS_PATIENT,
        `${where} references foreign patient(s) [${foreign.join(',')}], launch=Patient/${launchPatient}`,
      );
    }
  }

  /**
   * 強制授權 NDJSON ($export 批次輸出：每行一個資源)。
   * 任一行跨租戶/未標 → 403。回傳原字串 (通過時)。
   */
  enforceNdjson(ndjson: string, tenant: string): string {
    const lines = ndjson.split('\n').filter((l) => l.trim() !== '');
    for (const line of lines) {
      let resource: FhirResource;
      try {
        resource = JSON.parse(line);
      } catch {
        throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'unparseable NDJSON line');
      }
      if (resource.resourceType === 'OperationOutcome') continue;
      this.assertResource(resource, tenant);
    }
    return ndjson;
  }

  /** 將租戶過濾注入 search query (縱深防禦：讓 HAPI 先濾，BFF 仍逐物件複驗)。 */
  tenantSearchParam(tenant: string): { key: string; value: string } {
    return { key: '_security', value: `${this.config.tenant.securitySystem}|${tenant}` };
  }

  // ---- 🔴 Gate#4 修正：寫入端租戶強制 ----

  /**
   * 寫入前強制租戶：伺服器從可信 token 注入唯一 tenant 標籤。
   * - 客戶端若夾帶「其他」租戶標籤 → 拒 (不得換 tenant / 加第二 tenant)。
   * - 其餘非租戶 security tag 保留；本租戶標籤正規化為單一。
   * - Bundle (transaction/batch)：逐 entry.resource 強制 (含巢狀)。
   * 回傳已蓋章的資源 (deep-ish copy of meta)。
   */
  stampWriteTenant(resource: FhirResource, tenant: string): FhirResource {
    if (!resource || typeof resource !== 'object') {
      throw new AuthzForbiddenException(AuthzCode.CROSS_TENANT, 'unparseable write payload');
    }
    const type = resource.resourceType;
    if (type === 'Bundle') {
      const entries = Array.isArray(resource.entry) ? resource.entry : [];
      for (const entry of entries) {
        if (entry?.resource) entry.resource = this.stampWriteTenant(entry.resource, tenant);
      }
      // 🔴 Major(Codex b5)：不 early-return——續走下方邏輯蓋「Bundle 本身」meta.security，
      // 杜絕未標 Bundle 外層持久化後讀取端(enforce)因無標而放行的繞過。
    }
    const where = `${type ?? 'Resource'}/${resource.id ?? '(new)'}`;
    const existing = this.tenantCodes(resource);
    const foreign = existing.filter((c) => c !== tenant);
    if (foreign.length > 0) {
      throw new AuthzForbiddenException(
        AuthzCode.CROSS_TENANT,
        `write ${where} carries foreign tenant tag(s) [${foreign.join(',')}]`,
      );
    }
    // 重建 meta.security：移除所有本系統租戶標籤，蓋上唯一的 token 租戶。
    const meta = resource.meta ?? {};
    const others = Array.isArray(meta.security)
      ? meta.security.filter((t) => t?.system !== this.config.tenant.securitySystem)
      : [];
    resource.meta = {
      ...meta,
      security: [...others, { system: this.config.tenant.securitySystem, code: tenant }],
    };
    return resource;
  }
}

// --- 最小 FHIR 型別 (PoC)，避免引入完整 fhir types 套件 ---
export interface FhirCoding {
  system?: string;
  code?: string;
  display?: string;
}
export interface FhirMeta {
  security?: FhirCoding[];
  tag?: FhirCoding[];
  versionId?: string;
  lastUpdated?: string;
}
export interface FhirBundleEntry {
  fullUrl?: string;
  resource?: FhirResource;
  search?: { mode?: string };
  request?: { method?: string; url?: string };
}
export interface FhirResource {
  resourceType: string;
  id?: string;
  meta?: FhirMeta;
  entry?: FhirBundleEntry[];
  [k: string]: unknown;
}
