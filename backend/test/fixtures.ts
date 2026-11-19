import * as jwt from 'jsonwebtoken';
import {
  FHIR_CLIENT,
  FhirQuery,
  IFhirClient,
} from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { loadConfig } from '../src/config/configuration';
import { FhirUnavailableException } from '../src/common/authz-error';

/** 與 configuration 預設一致 (測試不設環境變數)。 */
const CFG = loadConfig({});
export const TENANT_SYSTEM = CFG.tenant.securitySystem;

export const TENANT_A = 'tenant-A';
export const TENANT_B = 'tenant-B';

export type AccountRole = 'family' | 'caregiver' | 'supervisor' | 'system';

/** 四種帳號的 SMART v2 scope (皆具 read+search，確保「租戶」而非 scope 成為唯一攔截點)。 */
const ROLE_SCOPES: Record<AccountRole, string> = {
  family: 'openid fhirUser patient/Patient.rs patient/Observation.rs',
  caregiver: 'openid fhirUser user/Patient.rs user/Observation.rs user/Encounter.rs',
  supervisor: 'openid fhirUser user/*.rs',
  system: 'system/*.rs',
};

export interface Account {
  role: AccountRole;
  tenant: string;
  token: string;
}

/** 以 configuration 預設秘鑰/issuer/audience 簽發有效 token。 */
export function mintToken(opts: {
  tenant: string;
  role: AccountRole;
  patient?: string;
  overrides?: Record<string, unknown>;
  expiresInSec?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    iss: CFG.smart.issuer,
    aud: CFG.smart.audience,
    iat: now,
    exp: now + (opts.expiresInSec ?? 3600),
    client_id: `client-${opts.role}`,
    sub: `${opts.role}@${opts.tenant}`,
    fhirUser: `Practitioner/${opts.role}-${opts.tenant}`,
    tenant: opts.tenant,
    scope: ROLE_SCOPES[opts.role],
    ...(opts.patient ? { patient: opts.patient } : {}),
    ...(opts.overrides ?? {}),
  };
  // overrides 可移除關鍵 claim (傳 undefined) 以測 fail-closed
  for (const k of Object.keys(opts.overrides ?? {})) {
    if (payload[k] === undefined) delete payload[k];
  }
  return jwt.sign(payload, CFG.smart.secret, { algorithm: CFG.smart.alg as jwt.Algorithm });
}

export function makeAccounts(): Record<string, Account> {
  return {
    familyA: { role: 'family', tenant: TENANT_A, token: mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1' }) },
    caregiverA: { role: 'caregiver', tenant: TENANT_A, token: mintToken({ tenant: TENANT_A, role: 'caregiver' }) },
    supervisorA: { role: 'supervisor', tenant: TENANT_A, token: mintToken({ tenant: TENANT_A, role: 'supervisor' }) },
    systemA: { role: 'system', tenant: TENANT_A, token: mintToken({ tenant: TENANT_A, role: 'system' }) },
    familyB: { role: 'family', tenant: TENANT_B, token: mintToken({ tenant: TENANT_B, role: 'family', patient: 'pat-B1' }) },
    caregiverB: { role: 'caregiver', tenant: TENANT_B, token: mintToken({ tenant: TENANT_B, role: 'caregiver' }) },
    supervisorB: { role: 'supervisor', tenant: TENANT_B, token: mintToken({ tenant: TENANT_B, role: 'supervisor' }) },
    systemB: { role: 'system', tenant: TENANT_B, token: mintToken({ tenant: TENANT_B, role: 'system' }) },
  };
}

// --- 種子資源 ---
function tagged(resourceType: string, id: string, tenant: string): FhirResource {
  return {
    resourceType,
    id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
  };
}

export const SEED: FhirResource[] = [
  tagged('Patient', 'pat-A1', TENANT_A),
  tagged('Observation', 'obs-A1', TENANT_A),
  tagged('Patient', 'pat-B1', TENANT_B),
  tagged('Observation', 'obs-B1', TENANT_B),
  // 未標租戶資源 (測 fail-closed)
  { resourceType: 'Patient', id: 'pat-untagged', meta: { versionId: '1' } },
];

/**
 * 假 FHIR 用戶端 (無需 HAPI)。
 * - read：依 id 直接回傳 (模擬 compartment-only store：不自動按租戶擋 read)。
 * - search/export：leaky=true 時「無視」注入的 _security 過濾，回傳跨租戶全部資料，
 *   用以證明「即使下游 compartment 外洩，BFF 伺服器端逐物件授權仍會攔下」(C-01 核心)。
 *   leaky=false 時模擬正常 HAPI，依 _security 過濾。
 */
export class FakeFhirStore implements IFhirClient {
  private readonly seed: FhirResource[];
  private createCounter = 0;
  lastConditionalCreate?: { partition: string; resourceType: string; ifNoneExist: string };
  constructor(private readonly leaky = false, seedInput: FhirResource[] = SEED) {
    // 複製一份，避免 create 推入時汙染跨測試共享的 SEED 常數。
    this.seed = [...seedInput];
  }

  async read(_partition: string, resourceType: string, id: string): Promise<FhirResource> {
    const hit = this.seed.find((r) => r.resourceType === resourceType && r.id === id);
    if (!hit) {
      return { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found' }] } as FhirResource;
    }
    return hit;
  }

  async search(_partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource> {
    let items = this.seed.filter((r) => r.resourceType === resourceType);
    if (!this.leaky) items = this.applySecurityFilter(items, query);
    items = this.applyQueryFilters(items, query); // identifier / status 等一般查詢過濾 (leaky 無關)
    const bundle = this.bundle('searchset', items);
    // 模擬 _include/_revinclude：把 match 資源參照到的目標資源一併帶回 (search.mode=include)。
    // leaky 時 include 目標「不」做租戶過濾 (模擬下游 compartment/chain join 外洩)，
    // 用以證明 BFF 逐物件授權連 include 進來的資源也會擋 (chained search 的授權面)。
    const includes = this.resolveIncludes(items, query);
    const includeFiltered = this.leaky ? includes : this.applySecurityFilter(includes, query);
    const entries = bundle.entry ?? [];
    for (const inc of includeFiltered) {
      entries.push({ fullUrl: `${inc.resourceType}/${inc.id}`, resource: inc, search: { mode: 'include' } });
    }
    bundle.entry = entries;
    return bundle;
  }

  /**
   * 解析 match 資源內的「正向」reference，取出被參照的 seed 資源 (模擬 `_include` forward include)。
   * 僅在 query 帶 `_include` 時啟用；無則回 [] (向後相容：不改既有搜尋結果)。
   * ⚠️ 刻意只模擬 `_include`(正向)：`_revinclude`(反向) 與 chained search 的實際比對語意
   *    由真 HAPI 整合測試 (integration.hapi.spec.ts) 驗證，不在此假實作，以免語意失真掩蓋繞過。
   */
  private resolveIncludes(matched: FhirResource[], query?: FhirQuery): FhirResource[] {
    if (!query || query._include === undefined) return [];
    const refs = new Set<string>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === 'reference' && typeof v === 'string') {
          const m = v.match(/(?:^|\/)([A-Za-z]+)\/([^/?#]+)/);
          if (m) refs.add(`${m[1]}/${m[2]}`);
        } else {
          walk(v);
        }
      }
    };
    matched.forEach(walk);
    const out: FhirResource[] = [];
    for (const ref of refs) {
      const [rt, id] = ref.split('/');
      const hit = this.seed.find((r) => r.resourceType === rt && r.id === id);
      if (hit && !out.includes(hit)) out.push(hit);
    }
    return out;
  }

  /** 假實作無分頁：單次 search 即回全量，searchAll 直接委派（租戶過濾/leaky 行為一致）。 */
  async searchAll(partition: string, resourceType: string, query?: FhirQuery): Promise<FhirResource> {
    return this.search(partition, resourceType, query);
  }

  async history(_partition: string, resourceType: string, id: string): Promise<FhirResource> {
    const base = this.seed.find((r) => r.resourceType === resourceType && r.id === id);
    const versions = base ? [base, { ...base, meta: { ...base.meta, versionId: '2' } }] : [];
    return this.bundle('history', versions);
  }

  async exportNdjson(_partition: string, exportPath: string, query?: FhirQuery): Promise<string> {
    // 解析 exportPath：`<Type>/$export`=type-level；`$export`=system；`Group/<id>/$export`=group(視為全租戶)。
    const typeMatch = /^\/?([A-Za-z]+)\/\$export$/.exec(exportPath);
    const resourceType = typeMatch ? typeMatch[1] : undefined;
    let items = resourceType ? this.seed.filter((r) => r.resourceType === resourceType) : this.seed.slice();
    if (!this.leaky) items = this.applySecurityFilter(items, query);
    return items.map((r) => JSON.stringify(r)).join('\n');
  }

  async create(_partition: string, resourceType: string, resource: FhirResource): Promise<FhirResource> {
    // 模擬 HAPI：存入(供讀回驗證落地內容)並回傳指派 id 的資源。controller 已在送入前去識別+蓋租戶。
    const stored = { ...resource, resourceType, id: resource.id ?? `new-${++this.createCounter}` };
    this.seed.push(stored);
    return stored;
  }

  async update(_partition: string, resourceType: string, id: string, resource: FhirResource): Promise<FhirResource> {
    const stored = { ...resource, resourceType, id };
    const idx = this.seed.findIndex((r) => r.resourceType === resourceType && r.id === id);
    if (idx >= 0) this.seed[idx] = stored;
    else this.seed.push(stored);
    return stored;
  }

  async delete(_partition: string, resourceType: string, id: string): Promise<void> {
    const idx = this.seed.findIndex((r) => r.resourceType === resourceType && r.id === id);
    if (idx >= 0) this.seed.splice(idx, 1);
  }

  /** 測試注入：交易若含此 resourceType 則整筆失敗(模擬 HAPI 拒絕)，用以驗「全成功或回滾」。 */
  public failTransactionOnType?: string;
  /** 測試注入：交易回應僅回 response.location(省略 inline resource)，用以驗 controller 的 location 容錯。 */
  public transactionLocationOnly = false;
  /** 測試注入：若設定，transaction 直接回此(異常)回應，用以驗 controller 嚴格驗 EoC→503(不假綠)。 */
  public transactionResponseOverride?: FhirResource;

  /**
   * 模擬 FHIR transaction：原子(先全驗，任一失敗→不套用任何、擲 503)；通過才一次套用並解析 urn:uuid 參照。
   * 回 transaction-response Bundle。確定性，供 /intake/case 回滾/成功測試。
   */
  async transaction(_partition: string, bundle: FhirResource): Promise<FhirResource> {
    if (this.transactionResponseOverride) return this.transactionResponseOverride; // 測試注入異常回應
    const entries = Array.isArray((bundle as any).entry) ? ((bundle as any).entry as any[]) : [];
    const idMap = new Map<string, string>();
    // ── 原子性 pass 1：全驗 + 解析冪等(ifNoneExist 命中=reuse)；任一失敗→整筆不套用 ──
    // 🔴 Major B(對抗審)：真 HAPI 的條件建立以「序列化」語意處理同一交易內多筆相同 If-None-Exist——
    //   第二筆起會命中前一筆（本交易內已規劃建立者）而「塌成一筆」(資料靜默遺失的生產風險)。
    //   故 reuse 不可只比對「交易前 seed」，必須同時偵測「本交易內已規劃、同型別同 ifNoneExist」的衝突，
    //   否則缺陷版(多照顧者共用冪等值)也會假性通過，使不塌測失去鑑別力(違 QF-07/08 陰性對照)。
    type Plan = { fullUrl?: string; resource: FhirResource; reuse?: FhirResource; dupOf?: Plan; id?: string };
    const plan: Plan[] = [];
    const plannedByKey = new Map<string, Plan>(); // `${resourceType}|${ifNoneExist}` → 先規劃建立者
    for (const e of entries) {
      const r = e?.resource as FhirResource | undefined;
      if (!r || !r.resourceType) {
        throw new FhirUnavailableException('transaction entry missing resource/resourceType');
      }
      if (this.failTransactionOnType && r.resourceType === this.failTransactionOnType) {
        throw new FhirUnavailableException(`simulated transaction failure on ${r.resourceType} (rolled back)`);
      }
      const ine: string | undefined = e?.request?.ifNoneExist;
      const reuse = ine ? this.findByIfNoneExist(r.resourceType, ine) : undefined;
      const p: Plan = { fullUrl: e.fullUrl, resource: r };
      if (reuse) {
        p.reuse = reuse; // 命中交易前既有 → reuse(冪等重放)
      } else if (ine) {
        const key = `${r.resourceType}|${ine}`;
        const prior = plannedByKey.get(key);
        if (prior) p.dupOf = prior; // 🔴 本交易內同型別同 ifNoneExist → 塌縮，指向先規劃者(不另建)
        else plannedByKey.set(key, p); // 首見 → 登記為本交易的規劃建立者
      }
      plan.push(p);
    }
    // ── pass 2：指派 id（僅實際 create；reuse 用既有 id；dup 指向先規劃者 id）+ 建 urn:uuid→Type/id 映射 ──
    for (const p of plan) {
      if (p.reuse) {
        if (p.fullUrl) idMap.set(p.fullUrl, `${p.reuse.resourceType}/${p.reuse.id}`);
      } else if (p.dupOf) {
        // 塌縮：指向先規劃者(plan 順序保證其已先指派 id)。
        const tid = p.dupOf.id;
        if (p.fullUrl && tid) idMap.set(p.fullUrl, `${p.dupOf.resource.resourceType}/${tid}`);
      } else {
        p.id = `new-${++this.createCounter}`;
        if (p.fullUrl) idMap.set(p.fullUrl, `${p.resource.resourceType}/${p.id}`);
      }
    }
    // ── pass 3：解析內部參照 + 一次寫入 (原子套用；reuse/dup 不重複建立) ──
    const respEntries = plan.map((p) => {
      if (p.reuse) {
        const resp = { status: '200 OK', location: `${p.reuse.resourceType}/${p.reuse.id}` };
        return this.transactionLocationOnly ? { response: resp } : { response: resp, resource: p.reuse };
      }
      if (p.dupOf) {
        // 🔴 塌縮：不新建、回指向先規劃者（200，模擬條件建立命中本交易內已規劃者）。
        const resp = { status: '200 OK', location: `${p.dupOf.resource.resourceType}/${p.dupOf.id}` };
        return { response: resp };
      }
      const stored = JSON.parse(JSON.stringify(p.resource)) as FhirResource;
      (stored as any).id = p.id;
      this.resolveUrnRefs(stored, idMap);
      this.seed.push(stored);
      const resp = { status: '201 Created', location: `${stored.resourceType}/${p.id}` };
      return this.transactionLocationOnly ? { response: resp } : { response: resp, resource: stored };
    });
    return { resourceType: 'Bundle', type: 'transaction-response', entry: respEntries } as unknown as FhirResource;
  }

  /** 遞迴把資源內的 reference(urn:uuid) 換成交易套用後的真實 Type/id。 */
  private resolveUrnRefs(node: unknown, idMap: Map<string, string>): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => this.resolveUrnRefs(n, idMap)); return; }
    const obj = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'reference' && typeof v === 'string' && idMap.has(v)) obj[k] = idMap.get(v);
      else if (v && typeof v === 'object') this.resolveUrnRefs(v, idMap);
    }
  }

  /**
   * 模擬 FHIR 條件式建立 (If-None-Exist)：命中 identifier 既有 → 回既有(created:false)；
   * 否則建立(created:true)。(JS 單執行緒下序列化；真正原子性由 HAPI 伺服器端提供。)
   */
  async conditionalCreate(
    partition: string,
    resourceType: string,
    resource: FhirResource,
    ifNoneExist: string,
  ): Promise<{ resource: FhirResource; created: boolean }> {
    this.lastConditionalCreate = { partition, resourceType, ifNoneExist };
    const hit = this.findByIfNoneExist(resourceType, ifNoneExist);
    if (hit) return { resource: hit, created: false };
    const created = await this.create(partition, resourceType, resource);
    return { resource: created, created: true };
  }

  /** If-None-Exist 比對 (identifier=sys|val [&_security=sys|code])：命中既有則回，供 conditionalCreate/transaction 共用。 */
  private findByIfNoneExist(resourceType: string, ifNoneExist: string): FhirResource | undefined {
    const m = ifNoneExist.match(/identifier=([^&]+)/);
    if (!m) return undefined;
    const [sys, val] = decodeURIComponent(m[1]).split('|');
    const sm = ifNoneExist.match(/_security=([^&]+)/);
    const secCode = sm ? decodeURIComponent(sm[1]).split('|')[1] : undefined;
    const statusMatch = ifNoneExist.match(/status=([^&]+)/);
    const status = statusMatch ? decodeURIComponent(statusMatch[1]) : undefined;
    return this.seed.find(
      (r) =>
        r.resourceType === resourceType &&
        ((r as { identifier?: Array<{ system?: string; value?: string }> }).identifier ?? []).some(
          (i) => i.system === sys && i.value === val,
        ) &&
        (status === undefined || (r as { status?: string }).status === status) &&
        (secCode === undefined || (r.meta?.security ?? []).some((t) => t.code === secCode)),
    );
  }

  /** 一般查詢過濾：identifier/status/code=system|value (供領域列表測試)。 */
  private applyQueryFilters(items: FhirResource[], query?: FhirQuery): FhirResource[] {
    if (!query) return items;
    let out = items;
    const idRaw = Array.isArray(query.identifier) ? query.identifier[0] : query.identifier;
    if (idRaw) {
      const [sys, val] = idRaw.split('|');
      out = out.filter((r) =>
        ((r as { identifier?: Array<{ system?: string; value?: string }> }).identifier ?? []).some(
          (i) => i.system === sys && i.value === val,
        ),
      );
    }
    const statusRaw = Array.isArray(query.status) ? query.status[0] : query.status;
    if (statusRaw) {
      // FHIR 逗號語意＝OR（如 status=final,amended,corrected）；對齊 HAPI，非精確字串比對。
      const allowed = statusRaw.split(',').map((s) => s.trim()).filter((s) => s !== '');
      out = out.filter((r) => allowed.includes((r as { status?: string }).status ?? ''));
    }
    const codeRaw = Array.isArray(query.code) ? query.code[0] : query.code;
    if (codeRaw) {
      // FHIR code search 的逗號語意是 OR；Dashboard 會一次查三個專屬 Observation code。
      const alternatives = codeRaw.split(',').map((part) => part.trim().split('|')).filter(([system, code]) => !!system && !!code);
      out = out.filter((r) =>
        (((r as { code?: { coding?: Array<{ system?: string; code?: string }> } }).code?.coding) ?? [])
          .some((coding) => alternatives.some(([system, code]) => coding.system === system && coding.code === code)),
      );
    }
    const patientRaw = Array.isArray(query.patient) ? query.patient[0] : query.patient;
    const subjectRaw = Array.isArray(query.subject) ? query.subject[0] : query.subject;
    const patientRef = typeof patientRaw === 'string' && patientRaw !== ''
      ? (patientRaw.includes('/') ? patientRaw : `Patient/${patientRaw}`) : undefined;
    const subjectRef = typeof subjectRaw === 'string' && subjectRaw !== ''
      ? (subjectRaw.includes('/') ? subjectRaw : `Patient/${subjectRaw}`) : undefined;
    if (patientRef || subjectRef) {
      const expected = patientRef ?? subjectRef;
      out = out.filter((r) => {
        // 真 HAPI 的 patient/subject 搜尋參數對 Task 對應 Task.for；替身一併比對 for.reference，
        // 否則以 Task 為載體的模組（申訴 complaint、交班 handover）清單會查無（baseline 診斷 B 類）。
        const rr = r as { subject?: { reference?: unknown }; patient?: { reference?: unknown }; for?: { reference?: unknown } };
        const ref = rr.subject?.reference ?? rr.patient?.reference ?? rr.for?.reference;
        return ref === expected;
      });
    }
    return out;
  }

  private applySecurityFilter(items: FhirResource[], query?: FhirQuery): FhirResource[] {
    const sec = query?._security;
    const val = Array.isArray(sec) ? sec[0] : sec;
    if (!val) return items;
    const code = val.split('|')[1];
    return items.filter((r) => r.meta?.security?.some((t) => t.code === code));
  }

  private bundle(type: string, resources: FhirResource[]): FhirResource {
    return {
      resourceType: 'Bundle',
      type,
      total: resources.length,
      entry: resources.map((r) => ({
        fullUrl: `${r.resourceType}/${r.id}`,
        resource: r,
        search: { mode: 'match' },
      })),
    };
  }
}

export { FHIR_CLIENT };
