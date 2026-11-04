import { Queue, Worker, DelayedError, type Job, type JobsOptions, type WorkerOptions } from "bullmq";
import type IORedis from "ioredis";
import { DownstreamBusyError, runDownstreamOnce, type RedisDedupeStore } from "./dedupeStore";
import { toBullMqThrow } from "./retryClassification";

/**
 * BullMQ transport for the outbox. The business idempotencyKey is used as the
 * BullMQ jobId, so enqueuing the same key twice is deduped by Redis itself —
 * a second transport-level guard on top of the OutboxProcessor's enqueue dedupe.
 * BullMQ's built-in attempts + backoff drive retries; exhausted jobs land on
 * the failed set, which is the DLQ surface.
 */
export interface ClaimJobData {
  idempotencyKey: string;
  kind: string;
  payload: unknown;
}

export const OUTBOX_QUEUE = "ltcs-outbox";

/**
 * `name` 讓同一 Redis 上可並存多個邏輯 outbox（例如不同送件通道、或測試隔離）。
 * 省略時用正式單一佇列 OUTBOX_QUEUE。
 */
export function createOutboxQueue(connection: IORedis, name = OUTBOX_QUEUE): Queue<ClaimJobData> {
  return new Queue<ClaimJobData>(name, { connection });
}

export async function enqueueClaim(
  queue: Queue<ClaimJobData>,
  data: ClaimJobData,
  opts: JobsOptions = {},
): Promise<Job<ClaimJobData>> {
  // 安全不變項放在 ...opts 之後，呼叫端不得覆蓋（否則會繞過防重/DLQ，Codex R1 Minor）：
  //   jobId = idempotencyKey → BullMQ 忽略重複 add（傳輸層冪等入列）；
  //   removeOnFail = false   → 失敗 job 保留為 DLQ 面。
  return queue.add("claim-submission", data, {
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 1000,
    ...opts,
    jobId: data.idempotencyKey,
    removeOnFail: false,
  });
}

/**
 * `opts` 可覆寫 BullMQ worker 參數（例如測試用短 lockDuration/stalledInterval，
 * 以便 kill-worker 後 stalled job 快速被接手）。connection 不可被覆寫。
 */
export function createOutboxWorker(
  connection: IORedis,
  handler: (data: ClaimJobData) => Promise<void>,
  opts: Partial<Omit<WorkerOptions, "connection">> = {},
  name = OUTBOX_QUEUE,
): Worker<ClaimJobData> {
  return new Worker<ClaimJobData>(
    name,
    async (job) => {
      await handler(job.data);
    },
    { concurrency: 4, ...opts, connection },
  );
}

export interface DedupedOutboxOptions extends Partial<Omit<WorkerOptions, "connection">> {
  /** 下游租約毫秒；應涵蓋一次合法 effect 的最長耗時。 */
  leaseMs?: number;
}

/**
 * 正式送件 worker：在 durable 的 BullMQ job 上，以 RedisDedupeStore【盡力抑制下游重放】。
 * （真正 exactly-once 仍需下游在自身交易內以 idempotencyKey 原子去重，見 dedupeStore 說明。）
 *
 * 關鍵（Codex R3 修正 C-01）：遇到 DownstreamBusyError（此刻他人持租約，可能是尚未散去的
 * stalled 原件，也可能其實已死）時，【不消耗 attemptsMade】，改用 moveToDelayed 延到租約 PTTL
 * 之後再試；如此在 Redis 正常情況下，「持租約者當機」會在租約過期後由某次重試完成 effect，
 * 不被普通失敗過早推進 DLQ（避免效果 0 次）。effect 真失敗則正常丟出 → attempts/backoff → DLQ。
 * （殘窗：leasePttl/moveToDelayed 失敗或 token 失效時，回退普通失敗/stalled 回收，非保證無損。）
 */
export function createDedupedOutboxWorker(
  connection: IORedis,
  dedupe: RedisDedupeStore,
  effect: (data: ClaimJobData) => Promise<void>,
  opts: DedupedOutboxOptions = {},
  name = OUTBOX_QUEUE,
): Worker<ClaimJobData> {
  const { leaseMs = 30_000, ...workerOpts } = opts;
  return new Worker<ClaimJobData>(
    name,
    async (job, token) => {
      const key = job.data.idempotencyKey;
      try {
        await runDownstreamOnce(dedupe, key, leaseMs, () => effect(job.data));
      } catch (e) {
        if (e instanceof DownstreamBusyError) {
          // 延後到租約可能過期之後；moveToDelayed 不計入 attemptsMade。
          // pttl>0：延到租約過期後；-2(已消失)：最小延遲再搶；-1(無 TTL、異常固定租約)：
          // 退避較久避免熱迴圈（正常 acquire 一律帶 PX，不會 -1）。
          const pttl = await dedupe.leasePttl(key);
          const delayMs = (pttl > 0 ? pttl : pttl === -1 ? 5_000 : 0) + 250;
          await job.moveToDelayed(Date.now() + delayMs, token);
          throw new DelayedError();
        }
        // 永久性(非重試)錯誤 → UnrecoverableError 直接進 DLQ，不浪費 attempts/backoff；
        // 暫時性錯誤 → 原錯重試(對齊參考狀態機 processor.ts 的 retryable 語意)。
        throw toBullMqThrow(e);
      }
    },
    { concurrency: 4, ...workerOpts, connection },
  );
}
