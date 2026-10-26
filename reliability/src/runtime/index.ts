/**
 * PoC runtime entrypoint: wires the durable scheduler + outbox over BullMQ/Redis.
 * This is a demonstration harness (not the production BFF). The authoritative
 * data source in production is the FHIR store; here we use in-memory domain
 * stores so the wiring can be exercised locally with `npm start`.
 */
import { SystemClock, MS, type Clock } from "../domain/clock";
import type { LicenseRecord } from "../domain/scheduler/licenseExpiryScan";
import type { IncidentRecord } from "../domain/scheduler/incidentDeadlineScan";
import type { ReconcileConfig } from "../domain/scheduler/reconciler";
import type { StoreReconcileReport } from "./fhir/reconcileToStore";
import { createConnection } from "./bullmq/connection";
import { createScanQueue, createScanWorker, scheduleReconcileScan } from "./bullmq/schedulerQueue";
import { createOutboxQueue, createDedupedOutboxWorker, enqueueClaim } from "./bullmq/outboxQueue";
import { RedisDedupeStore } from "./bullmq/dedupeStore";
import { RedisFlagStore } from "./redisFlagStore";
import { reconcileAllTenants, inMemoryTenantReader, type TenantRecordReader, type AllTenantsReport, type ReconcileLockOptions } from "./liveReconcile";
import { ensureRedisReadyOrExit } from "./startup";

type RedisConn = ReturnType<typeof createConnection>;

/**
 * 掃描一輪 live 對帳的【正向接線入口】（匯出以供 runtime 接線回歸測試）：
 * 真 reader + per-tenant 迴圈 + **RedisFlagStore 持久 sink**。此函式即 scan worker 的實際內容；
 * 若有人把 sink 退回 in-memory，runtime-wiring 測試的「另開 RedisFlagStore 讀得到 flag」斷言會變紅。
 *
 * lockOpts（可選）：多 process/replica 部署時注入 per-tenant 分散式鎖（見 distributedLock）；
 * 不注入＝single-process 無鎖（預設）。鎖為盡力而為、非嚴格互斥（見 distributedLock 誠實限制）。
 */
export function reconcileScanOnce(
  connection: RedisConn,
  reader: TenantRecordReader,
  cfg: ReconcileConfig,
  clock: Clock = SystemClock,
  lockOpts?: ReconcileLockOptions,
): Promise<AllTenantsReport> {
  return reconcileAllTenants(clock, cfg, reader, (tenant) => new RedisFlagStore(connection, tenant), lockOpts);
}

export async function main(): Promise<void> {
  // 啟動守門（接線抽成 ensureRedisReadyOrExit，見 startup.test.ts 回歸測試）：
  // 不可達/版本過舊 → 拒啟(exit1、不建 queue)；AOF 未開 → 警告放行。
  if (!(await ensureRedisReadyOrExit())) return;

  const connection = createConnection();

  // --- demo domain state（多租戶示範；正式環境由 FHIR 分頁讀取器取代 reader） ---
  const licenses: LicenseRecord[] = [
    { id: "L1", tenant: "demo", holderRef: "Practitioner/1", licenseType: "照服員結業證書", expiresAt: SystemClock.now() + 10 * MS.day },
  ];
  const incidents: IncidentRecord[] = [
    { id: "I1", tenant: "demo", subjectRef: "Patient/9", category: "elder-protection", occurredAt: SystemClock.now() - MS.hour, legalDeadlineAt: SystemClock.now() + 2 * MS.hour },
  ];
  // 真 reader（per-tenant 完整讀取）；tenants 為【明示 registry】（含零 records 租戶，確保 close-stale）。
  // RedisFlagStore 為持久 FlagSink（寫入 Redis；正常重啟是否不丟取決於部署的 AOF/RDB 設定，見 redisFlagStore.ts 註）。
  // 正式環境換成租戶 registry + FHIR 分頁讀取器。
  // ⚠️ single-process：跨 process/pod 同租戶並發仍需分散式鎖（部署殘留）。
  const tenantRegistry = ["demo"];
  const reader = inMemoryTenantReader(tenantRegistry, licenses, incidents);
  const cfg = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

  // 下游去重建構塊：在 durable 的 BullMQ job 上，盡力讓下游「重放不重複、busy 不丟」；
  // 真正 end-to-end exactly-once 仍需接真下游並由其以 idempotencyKey 原子去重（見 dedupeStore 說明）。
  const dedupe = new RedisDedupeStore(connection);

  // --- scheduler（live 佈線：per-tenant 迴圈 + RedisFlagStore 持久對帳；取代原 in-memory reconcile） ---
  // ⚠️ 跨 process 分散式鎖不在本輪＝部署殘留；此為 single-process 佈線。
  const scanQueue = createScanQueue(connection);
  await scheduleReconcileScan(scanQueue, 60_000);
  const scanWorker = createScanWorker(connection, async () => {
    // 正向接線走 reconcileScanOnce（＝測試鎖住的同一入口）。失敗隔離：某租戶拋錯不中斷其他。
    try {
      const { reports } = await reconcileScanOnce(connection, reader, cfg);
      for (const [tenant, rep] of reports) console.log("[scan]", tenant, rep);
    } catch (err) {
      // 不吞錯：先把 partial success 的 reports 與各租戶錯誤記錄下來，再原樣 rethrow 交 BullMQ。
      if (err instanceof AggregateError) {
        const partial = err as AggregateError & { reports?: Map<string, StoreReconcileReport>; tenantErrors?: Map<string, Error> };
        for (const [tenant, rep] of partial.reports ?? []) console.log("[scan] (partial-ok)", tenant, rep);
        for (const [tenant, e] of partial.tenantErrors ?? []) console.error("[scan] (tenant-failed)", tenant, e.message);
      }
      // 註：scan job 目前未設 attempts/backoff（見 schedulerQueue），故此次 throw 不觸發 BullMQ 自動重試；
      //     真正再試＝下一個 60s 排程週期（冪等補掃可接受）。拋出僅供 BullMQ 記錄為 failed。
      throw err;
    }
  });

  // --- outbox ---
  // 真 durable store = BullMQ job 本身（已落 Redis）；retry/backoff/DLQ 走 BullMQ-native。
  // createDedupedOutboxWorker 以租約+commit 做下游一次性，busy 時 moveToDelayed 延後不消耗重試。
  const outboxQueue = createOutboxQueue(connection);
  const outboxWorker = createDedupedOutboxWorker(
    connection,
    dedupe,
    async (_data) => {
      // demo effect：真實環境改為對申報端點送件，並由下游以同一 idempotencyKey 去重；失敗時 throw。
    },
    { leaseMs: 30_000 },
  );

  await enqueueClaim(outboxQueue, { idempotencyKey: "CLAIM-DEMO-1", kind: "claim-submission", payload: { amount: 1234 } });

  console.log("[reliability] running. Ctrl-C to stop.");
  process.on("SIGINT", async () => {
    await Promise.allSettled([scanWorker.close(), outboxWorker.close(), scanQueue.close(), outboxQueue.close()]);
    connection.disconnect();
    process.exit(0);
  });
}

// 只有「直接執行本檔」(npm start / tsx src/runtime/index.ts) 才跑 main；被測試 import 時不自動執行。
import { argv } from "node:process";
import { fileURLToPath } from "node:url";
const isDirectRun = argv[1] !== undefined && fileURLToPath(import.meta.url) === argv[1];
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
