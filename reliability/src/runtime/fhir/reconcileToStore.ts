import type { Clock } from "../../domain/clock";
import { InMemoryFlagStore } from "../../domain/scheduler/flags";
import { scanLicenseExpiry, LICENSE_FLAG_PREFIX, type LicenseRecord } from "../../domain/scheduler/licenseExpiryScan";
import { scanIncidentDeadline, INCIDENT_FLAG_PREFIX, type IncidentRecord } from "../../domain/scheduler/incidentDeadlineScan";
import type { ReconcileConfig } from "../../domain/scheduler/reconciler";
import type { AsyncFlagStore } from "./fhirFlagSink";

export interface StoreReconcileReport {
  ranAt: number;
  upserted: number;
  resolved: number;
}

// 不可外部命名的私有品牌 symbol：一般物件字面值無法產生此鍵 → 無法偽造 AuthoritativeTenantInput，
// 只能經 authoritativeTenantInput() 產生（Codex Major：原本只是 interface 可被任意物件冒充）。
declare const AUTHORITATIVE_BRAND: unique symbol;

/**
 * 「某租戶當前完整權威 records」的【真品牌型別】。只能經 `authoritativeTenantInput()` 建構，把
 * 「完整性＋單租戶」從註解升為程式契約：reconcileToStore 不收裸陣列、也收不到偽造物件。
 * 真正的分頁讀盡證明由上游讀取器承擔（抓取任一頁失敗不得建此物件），且建構時做防禦性複製+凍結，
 * 杜絕「建構後再 push 他租戶 record」的事後 mutation 繞過。
 */
export interface AuthoritativeTenantInput {
  readonly [AUTHORITATIVE_BRAND]: true;
  readonly tenant: string;
  readonly complete: true;
  readonly licenses: ReadonlyArray<LicenseRecord>;
  readonly incidents: ReadonlyArray<IncidentRecord>;
}

/**
 * 建構 AuthoritativeTenantInput。驗每筆 record 的 tenant 一致（否則 fail-closed 丟錯），並對陣列與
 * 元素做防禦性複製+凍結（事後 mutate 原陣列/元素無法影響已建構的權威集）。
 * 呼叫端語意：「我已讀取 tenant 的『當前全部』licenses/incidents（分頁讀盡），這是完整權威集」。
 */
export function authoritativeTenantInput(
  tenant: string,
  licenses: ReadonlyArray<LicenseRecord>,
  incidents: ReadonlyArray<IncidentRecord>,
): AuthoritativeTenantInput {
  const lic = Object.freeze(licenses.map((r) => Object.freeze({ ...r })));
  const inc = Object.freeze(incidents.map((r) => Object.freeze({ ...r })));
  for (const l of lic) {
    if (l.tenant !== tenant) throw new Error(`authoritativeTenantInput: license ${l.id} tenant=${l.tenant} ≠ ${tenant}`);
  }
  for (const i of inc) {
    if (i.tenant !== tenant) throw new Error(`authoritativeTenantInput: incident ${i.id} tenant=${i.tenant} ≠ ${tenant}`);
  }
  // brand 僅存在於型別（runtime 不放該 key）。**凍結外殼**：tenant/complete/licenses/incidents 不可被
  // 事後重新賦值（Codex r7：外殼可重賦值＝繞過）。以 as 轉型標記為權威輸入。
  return Object.freeze({ tenant, complete: true, licenses: lic, incidents: inc }) as unknown as AuthoritativeTenantInput;
}

/**
 * 以持久 AsyncFlagStore（FhirFlagSink）做對帳。告警落 FHIR（跨 process 重啟不丟/不重複），
 * close-stale 以 store 的「完整權威單租戶快照」為準。
 *
 * per-tenant 紅線【程式強制】(Codex Critical)：**store.tenant 是唯一真相**。input 必為 branded
 * AuthoritativeTenantInput，且其 tenant 必須等於 store.tenant，否則在任何寫入前 fail-closed 丟錯
 * ——杜絕「A-token sink 配 B input」這種 token 與內容錯配而把 B 資料以 A 身分寫入的繞過。
 *
 * 設計：重用既有【純 sync 掃描】把「當前該存在的告警」算進拋棄式 buffer；desired 的 dedupeKey 集
 * 即 active 集（單一真相）。snapshot() 失敗（含後端 503）→ 整體中止、不做任何 close-stale。
 *
 * 🔴 per-tenant 序列化【模組層強制】(Lane-p0 M-6)：同一租戶的 reconcile 在本 process 內被序列化
 * （per-tenant async 互斥），不依賴呼叫端自律——否則並發同租戶可能「A 剛 upsert 的 key 被 B 以較舊
 * 快照 close-stale 誤關」。⚠️ 此為【in-process】序列化；跨 process/pod 的同租戶並發需分散式鎖
 * （Redis 等），屬部署/切換窗口殘留。
 */
// in-process per-tenant 互斥：每租戶一條 promise 鏈，後到者等前者 settle 才跑；尾端 GC 避免無限成長。
const tenantTails = new Map<string, Promise<unknown>>();
async function runExclusivePerTenant<T>(tenant: string, fn: () => Promise<T>): Promise<T> {
  const prev = tenantTails.get(tenant) ?? Promise.resolve();
  const result = prev.then(() => fn(), () => fn()); // 不論前者成敗，輪到我才跑
  const tail = result.then(() => {}, () => {}); // 供下一個排隊者接續（吞掉結果/錯誤）
  tenantTails.set(tenant, tail);
  try {
    return await result;
  } finally {
    if (tenantTails.get(tenant) === tail) tenantTails.delete(tenant); // 我是隊尾 → 清掉
  }
}

export async function reconcileToStore(
  clock: Clock,
  cfg: ReconcileConfig,
  input: AuthoritativeTenantInput,
  store: AsyncFlagStore,
): Promise<StoreReconcileReport> {
  // 同一 store.tenant 的 reconcile 序列化（模組強制，不靠呼叫端）。
  return runExclusivePerTenant(store.tenant, () => reconcileToStoreInner(clock, cfg, input, store));
}

async function reconcileToStoreInner(
  clock: Clock,
  cfg: ReconcileConfig,
  input: AuthoritativeTenantInput,
  store: AsyncFlagStore,
): Promise<StoreReconcileReport> {
  // own-string 欄位守門：欄位必須是「自有」字串（Object.hasOwn，排除原型繼承）。
  const requireOwnString = (o: object, field: string, label: string): string => {
    // 先 Object.hasOwn 再讀值（Codex r7 Minor）：避免「繼承 getter」在讀取時被觸發。
    if (!Object.hasOwn(o, field)) throw new Error(`reconcileToStore: ${label} missing own string '${field}'`);
    const v = (o as Record<string, unknown>)[field];
    if (typeof v !== "string" || v === "") {
      throw new Error(`reconcileToStore: ${label} missing own non-empty string '${field}'`);
    }
    return v;
  };
  // own 有限數字欄位守門（Codex Major B2）：時間欄位必須是【自有】有限數字，擋 "not-a-number"/NaN/Infinity/缺欄位
  // ——否則壞資料會被 scan 當成有效，upsert 壞告警或誤 resolve。完整語意驗證在此【權威邊界】做，對所有 reader 生效。
  const requireOwnFiniteNumber = (o: object, field: string, label: string): number => {
    if (!Object.hasOwn(o, field)) throw new Error(`reconcileToStore: ${label} missing own number '${field}'`);
    const v = (o as Record<string, unknown>)[field];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error(`reconcileToStore: ${label} field '${field}' must be a finite number (got ${JSON.stringify(v)})`);
    }
    return v;
  };

  // 輸入外殼完整性（Codex r7 Major，屬本模組責任）：complete/licenses/incidents 必須是【自有】欄位、
  // 集合必須是真陣列——擋「集合只在原型鏈」「complete 繼承」等外殼繞過。
  if (!Object.hasOwn(input, "complete") || (input as { complete?: unknown }).complete !== true) {
    throw new Error(`reconcileToStore: input missing own complete===true`);
  }
  if (!Object.hasOwn(input, "licenses") || !Array.isArray(input.licenses)) {
    throw new Error(`reconcileToStore: input.licenses must be an own array`);
  }
  if (!Object.hasOwn(input, "incidents") || !Array.isArray(input.incidents)) {
    throw new Error(`reconcileToStore: input.incidents must be an own array`);
  }

  // 外層 tenant 錨：input.tenant 必須是自有字串且等於 store.tenant（亦擋「records 為空但 input.tenant
  // 錯配」→否則 close-stale 誤關 store 既有告警）。store.tenant 為唯一真相錨。
  if (requireOwnString(input, "tenant", "input") !== store.tenant) {
    throw new Error(`reconcileToStore: input.tenant=${input.tenant} ≠ store.tenant=${store.tenant}（token 與內容錯配）`);
  }

  // 🔴 邊界逐筆重驗（Codex Critical/Major）：不信任 branded input——它可經 spread/Object.assign/原型
  // 污染衍生。故每筆 record 複製成【無原型物件】(Object.create(null))：任何 Object.prototype 污染
  // （tenant/id/reportedAt/obligationVersion…）對副本零影響，scan 只讀得到自有欄位。再驗 tenant/id
  // 為自有字串且 tenant===store.tenant，然後凍結才使用；任一不符 → snapshot/upsert 前 fail-closed。
  const nullProtoCopy = <T extends object>(r: T): T => Object.assign(Object.create(null) as T, r);
  const licenses: LicenseRecord[] = input.licenses.map((r) => {
    const copy = nullProtoCopy(r);
    const id = requireOwnString(copy, "id", "license");
    if (requireOwnString(copy, "tenant", `license ${id}`) !== store.tenant) {
      throw new Error(`reconcileToStore: license ${id} tenant=${copy.tenant} ≠ store.tenant=${store.tenant}`);
    }
    // 完整必要欄位驗證（Codex Major B2）：holderRef/licenseType 自有非空字串、expiresAt 自有有限數字。
    requireOwnString(copy, "holderRef", `license ${id}`);
    requireOwnString(copy, "licenseType", `license ${id}`);
    requireOwnFiniteNumber(copy, "expiresAt", `license ${id}`);
    return Object.freeze(copy);
  });
  const incidents: IncidentRecord[] = input.incidents.map((r) => {
    const copy = nullProtoCopy(r);
    const id = requireOwnString(copy, "id", "incident");
    if (requireOwnString(copy, "tenant", `incident ${id}`) !== store.tenant) {
      throw new Error(`reconcileToStore: incident ${id} tenant=${copy.tenant} ≠ store.tenant=${store.tenant}`);
    }
    // 完整必要欄位驗證（Codex Major B2）：subjectRef/category 自有非空字串、occurredAt/legalDeadlineAt 自有有限數字。
    requireOwnString(copy, "subjectRef", `incident ${id}`);
    requireOwnString(copy, "category", `incident ${id}`);
    requireOwnFiniteNumber(copy, "occurredAt", `incident ${id}`);
    requireOwnFiniteNumber(copy, "legalDeadlineAt", `incident ${id}`);
    // optional 欄位【一旦提供就影響判斷/dedupeKey】，故「提供則必須合法」（Codex r2 B2）：
    //  reportedAt（存在＝已通報、改變 on-time/late 判定）須有限數字；obligationVersion（併入 dedupeKey）須非空字串。
    //  省略＝語意為「未通報 / 無版本」＝合法（不 hasOwn 則跳過）。reportedAt:null/NaN 等壞值會被擋。
    if (Object.hasOwn(copy, "reportedAt")) requireOwnFiniteNumber(copy, "reportedAt", `incident ${id}`);
    if (Object.hasOwn(copy, "obligationVersion")) requireOwnString(copy, "obligationVersion", `incident ${id}`);
    return Object.freeze(copy);
  });

  // 🔴 先取快照【再】寫入（Codex Critical）：snapshot 由後端依「token 導出的租戶」回傳，FhirFlagSink
  // 會驗 snapshot.tenant === store.tenant。若 store.tenant 是自報而 token 其實是別的租戶，snapshot 會
  // 在【任何 upsert 之前】丟錯中止。snapshot 失敗(含 503)同樣在寫入前中止。此快照同時供 close-stale。
  // ⚠️ concurrency：同租戶 reconcile 的【in-process 序列化】已由外層 reconcileToStore 的
  //    runExclusivePerTenant【模組層強制】(M-6)，不靠呼叫端。跨 process/pod 的同租戶並發仍需
  //    分散式鎖（部署/切換窗口殘留）——否則舊快照可能 resolve 掉另一 process 剛刷新的 key。
  const snapshot = await store.snapshot();

  const now = clock.now();

  // 純 sync 掃描 → buffer（用已重驗的本地副本）。desired 的 key 集即「當前應存在」active 集。
  const buffer = new InMemoryFlagStore();
  scanLicenseExpiry(now, cfg.license, licenses, buffer);
  scanIncidentDeadline(now, cfg.incident, incidents, buffer);
  const desired = buffer.list();
  const activeKeys = new Set<string>(desired.map((f) => f.dedupeKey));

  // upsert 每筆 desired（idempotent；命中既有→後端刷新內容保留 createdAt）。
  for (const flag of desired) {
    await store.upsert(flag);
  }

  // close-stale：關閉本模組命名空間下不在 active 集的既有告警（用上面寫入前取得的快照；pre-upsert
  // 快照不含剛 upsert 的新 flag，但新 flag 本就在 activeKeys→不會被關，正確）。
  let resolved = 0;
  for (const flag of snapshot) {
    const managed =
      flag.dedupeKey.startsWith(LICENSE_FLAG_PREFIX) || flag.dedupeKey.startsWith(INCIDENT_FLAG_PREFIX);
    if (managed && !activeKeys.has(flag.dedupeKey)) {
      if (await store.resolve(flag.dedupeKey)) resolved += 1;
    }
  }

  return { ranAt: now, upserted: desired.length, resolved };
}
