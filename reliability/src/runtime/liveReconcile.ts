import type { Clock } from "../domain/clock";
import type { LicenseRecord } from "../domain/scheduler/licenseExpiryScan";
import type { IncidentRecord } from "../domain/scheduler/incidentDeadlineScan";
import type { ReconcileConfig } from "../domain/scheduler/reconciler";
import type { AsyncFlagStore } from "./fhir/fhirFlagSink";
import { reconcileToStore, authoritativeTenantInput, type StoreReconcileReport } from "./fhir/reconcileToStore";
import { withTenantLock, type DistributedLock } from "./distributedLock";

/**
 * 「真 reader」介面（per-tenant 完整讀取）：
 *  - tenants()：回「應被對帳的租戶全集」。**必須是權威租戶清單（registry）**，不可只由當前 records
 *    推導——否則「records 全部消失的租戶」會從清單消失、其舊告警永遠不被 close-stale 關閉（Codex Major）。
 *  - recordsFor(tenant)：回該租戶「當前全部」licenses/incidents（分頁讀盡；抓取失敗不得回部分）。
 * PoC 以記憶體 demo 實作；正式環境換成「租戶 registry + FHIR 分頁讀取器」。
 */
export interface TenantRecordReader {
  tenants(): Promise<string[]> | string[];
  recordsFor(tenant: string): Promise<{ licenses: LicenseRecord[]; incidents: IncidentRecord[] }> | { licenses: LicenseRecord[]; incidents: IncidentRecord[] };
}

export interface AllTenantsReport {
  reports: Map<string, StoreReconcileReport>;
  errors: Map<string, Error>;
  /** 因分散式鎖被他 process 持有而【本輪跳過】的租戶（交持鎖者、下一輪再試）；未用鎖時為空。 */
  skipped: Set<string>;
}

/** 跨 process 分散式鎖選項（可選）：提供時，每租戶 reconcile 在 per-tenant 鎖下執行；取不到鎖＝跳過。 */
export interface ReconcileLockOptions {
  lock: DistributedLock;
  /** 鎖 TTL（ms）——須穩定大於單輪 per-tenant reconcile 上限（本鎖不續租，見 distributedLock 說明）。 */
  ttlMs: number;
  /** 鎖鍵前綴（可選，測試隔離用；預設見 tenantLockKey）。 */
  prefix?: string;
}

/**
 * live 對帳一輪：逐租戶（per-tenant 迴圈）讀「當前全部」→ 以該租戶綁定的 AsyncFlagStore（正式為
 * RedisFlagStore，持久）做 reconcileToStore（upsert desired + close-stale）。每租戶的 reconcile 由
 * reconcileToStore 的 M-6 in-process 序列化；store 以 store.tenant 為唯一真相錨逐筆重驗。
 *
 * 失敗隔離（Codex Major）：某租戶拋錯【不中斷】其他租戶——逐筆 try/catch 收集，全部跑完後若有錯誤
 * 以【標準 AggregateError】聚合拋出：`err.errors`＝各租戶 Error 陣列（native 語意），另附 `err.reports`
 * ＝成功租戶的 report Map（供呼叫端記錄 partial success）。tenants() 去重，避免重跑覆蓋。
 *
 * 跨 process 分散式鎖（可選 lockOpts）：提供時，每租戶的「讀→reconcile→close-stale」臨界區在 per-tenant
 * 分散式鎖下執行；取不到鎖（他 process 持有）＝本輪跳過該租戶（記入 skipped、交持鎖者）。未提供＝single-process
 * 行為不變。⚠️ TTL 鎖為盡力而為、非嚴格互斥（STW>TTL 仍可能雙進），見 distributedLock 誠實限制。
 */
export async function reconcileAllTenants(
  clock: Clock,
  cfg: ReconcileConfig,
  reader: TenantRecordReader,
  makeStore: (tenant: string) => AsyncFlagStore,
  lockOpts?: ReconcileLockOptions,
): Promise<AllTenantsReport> {
  const reports = new Map<string, StoreReconcileReport>();
  const errors = new Map<string, Error>();
  const skipped = new Set<string>();
  const seen = new Set<string>();
  for (const tenant of await reader.tenants()) {
    if (seen.has(tenant)) continue; // 去重：重複租戶不重跑
    seen.add(tenant);
    try {
      // 臨界區：讀「當前全部」→ 建權威輸入 → reconcileToStore（upsert+close-stale）。跨 process 鎖包住整段，
      // 否則他 process 的舊快照可能 close-stale 掉本 process 剛 upsert 的 key（反之亦然）。
      const critical = async (): Promise<StoreReconcileReport> => {
        const recs = await reader.recordsFor(tenant);
        const input = authoritativeTenantInput(tenant, recs.licenses, recs.incidents);
        const store = makeStore(tenant);
        if (store.tenant !== tenant) throw new Error(`makeStore(${tenant}) 回傳 store.tenant=${store.tenant} 不符`);
        return reconcileToStore(clock, cfg, input, store);
      };
      if (lockOpts) {
        const outcome = await withTenantLock(lockOpts.lock, tenant, lockOpts.ttlMs, critical, lockOpts.prefix);
        if (outcome.ran) reports.set(tenant, outcome.result);
        else skipped.add(tenant); // 他 process 持鎖，本輪交給它
      } else {
        reports.set(tenant, await critical());
      }
    } catch (e) {
      // 單租戶失敗不中斷其他租戶（避免一租戶壞掉拖垮全輪補掃）。
      errors.set(tenant, e instanceof Error ? e : new Error(String(e)));
    }
  }
  if (errors.size > 0) {
    const detail = [...errors.entries()].map(([t, e]) => `${t}: ${e.message}`).join("; ");
    // 標準 AggregateError：native `.errors`＝各租戶原始 Error 陣列（依出現順序、保留 stack/型別）。
    // 額外附 `.reports`＝成功租戶 report Map、`.tenantErrors`＝tenant→Error 精確對應（不覆蓋 native `.errors`）。
    const agg = new AggregateError([...errors.values()], `reconcileAllTenants: ${errors.size} tenant(s) failed: ${detail}`);
    const tagged = agg as AggregateError & { reports: Map<string, StoreReconcileReport>; tenantErrors: Map<string, Error>; skipped: Set<string> };
    tagged.reports = reports;
    tagged.tenantErrors = errors;
    tagged.skipped = skipped;
    throw agg;
  }
  return { reports, errors, skipped };
}

/**
 * 記憶體 demo reader。tenants ＝【明示 registry】（不由 records 推導），licenses/incidents 依 tenant 分組。
 * 正式環境以「租戶 registry + FHIR 分頁讀取器」取代。
 */
export function inMemoryTenantReader(tenants: string[], licenses: LicenseRecord[], incidents: IncidentRecord[]): TenantRecordReader {
  const registry = [...new Set(tenants)];
  return {
    tenants: () => registry,
    recordsFor: (tenant) => ({
      licenses: licenses.filter((l) => l.tenant === tenant),
      incidents: incidents.filter((i) => i.tenant === tenant),
    }),
  };
}
