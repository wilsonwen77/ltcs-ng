/**
 * 測試專用 fixture：一個「會卡住、可被 SIGKILL」的 outbox worker 子行程。
 *
 * 由 kill-worker.integration.test.ts 以 `node --import tsx` spawn。它故意在處理 job 的
 * 過程中永久阻塞（never resolve），使 BullMQ 的 job 一直停在 active、lock 由本行程持有。
 * 父行程 SIGKILL 本行程後，lock 不再續租 → 逾時 → job 變 stalled → 被另一個 worker 補做。
 *
 * 不是生產程式；僅存在於 test/fixtures。
 *
 * 環境變數合約：
 *   REDIS_URL         Redis 連線
 *   QUEUE_NAME        獨立佇列名（測試隔離）
 *   MODE=before|lease|after
 *     before：一進 handler 就卡住（未取租約、未生效）→ 驗「訊息不丟」。
 *     lease ：取得下游租約後卡住（未生效）→ 驗 C-01「持租約者當機、job 不可被當完成」。
 *     after ：生效並 commit 後卡住 → 驗下游去重擋住重放、效果仍=1。
 *   DEDUPE_KEY        下游去重鍵（= job 的 idempotencyKey）
 *   EFFECT_COUNTER    每次真正生效就 INCR 的 Redis 鍵
 *   STARTED_MARKER    before/lease：取得租約(或進 handler)後 set，父行程據此 kill
 *   DONE_MARKER       after：effect+commit 成功後才 set，父行程據此確認「已生效」再 kill
 *   LEASE_MS          lease/after 的租約毫秒（lease 模式用短值讓租約快過期）
 */
import { createConnection } from "../../src/runtime/bullmq/connection";
import { createOutboxWorker } from "../../src/runtime/bullmq/outboxQueue";
import { RedisDedupeStore, runDownstreamOnce } from "../../src/runtime/bullmq/dedupeStore";

const MODE = (process.env.MODE ?? "after") as "before" | "lease" | "after";
const DEDUPE_KEY = process.env.DEDUPE_KEY ?? "";
const EFFECT_COUNTER = process.env.EFFECT_COUNTER ?? "";
const STARTED_MARKER = process.env.STARTED_MARKER ?? "";
const DONE_MARKER = process.env.DONE_MARKER ?? "";
const LEASE_MS = Number(process.env.LEASE_MS ?? "10000");
const QUEUE_NAME = process.env.QUEUE_NAME || undefined;

async function main(): Promise<void> {
  const connection = createConnection();
  const dedupe = new RedisDedupeStore(connection);

  createOutboxWorker(
    connection,
    async () => {
      if (MODE === "before") {
        if (STARTED_MARKER) await connection.set(STARTED_MARKER, "1");
        await new Promise<never>(() => {}); // 未取租約、未生效就卡住
        return;
      }

      if (MODE === "lease") {
        // 取得租約後卡住（不 effect、不 commit、不 release）。模擬「持租約者當機」。
        const token = await dedupe.acquire(DEDUPE_KEY, LEASE_MS);
        if (!token) throw new Error("[blocking-worker] lease 模式應成功取得租約，卻拿到 null");
        if (STARTED_MARKER) await connection.set(STARTED_MARKER, "1");
        await new Promise<never>(() => {});
        return;
      }

      // after：走完安全序列（acquire→生效→commit），再設 DONE_MARKER，再卡住。
      await runDownstreamOnce(dedupe, DEDUPE_KEY, LEASE_MS, async () => {
        if (EFFECT_COUNTER) await connection.incr(EFFECT_COUNTER);
      });
      if (DONE_MARKER) await connection.set(DONE_MARKER, "1");
      await new Promise<never>(() => {});
    },
    // lockDuration 短 → 被殺後 lock 快過期；stalledInterval 短 → stalled-check 節流鍵
    // (TTL=stalledInterval) 快過期，補做 worker 才能立即接手。
    { lockDuration: 3000, stalledInterval: 1000 },
    QUEUE_NAME,
  );
}

main().catch((err) => {
  console.error("[blocking-worker] fatal", err);
  process.exit(1);
});
