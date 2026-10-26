import { Queue, Worker, type Job } from "bullmq";
import type IORedis from "ioredis";

/**
 * Durable scheduler transport. A BullMQ repeatable job fires on a fixed cadence
 * regardless of any FHIR resource change, which is exactly why it can recover
 * conditions a Subscription misses. The repeat state lives in Redis, so the
 * timer survives process restarts (durable).
 */
export const SCAN_QUEUE = "ltcs-reliability-scan";
export const SCAN_JOB = "reconcile";

// queueName 預設為 canonical SCAN_QUEUE；可選覆寫僅供測試以【隔離 queue】做真 BullMQ 端到端
// （不碰共用 canonical queue、不搶正式 repeat job）。正常 runtime 一律用預設。
export function createScanQueue(connection: IORedis, queueName: string = SCAN_QUEUE): Queue {
  return new Queue(queueName, { connection });
}

/** Register the recurring reconciliation scan (default: every 60s). */
export async function scheduleReconcileScan(
  queue: Queue,
  everyMs = 60_000,
): Promise<void> {
  await queue.add(
    SCAN_JOB,
    {},
    {
      repeat: { every: everyMs },
      jobId: SCAN_JOB, // single canonical repeatable scan
      removeOnComplete: 100,
      removeOnFail: 100,
    },
  );
}

export function createScanWorker(
  connection: IORedis,
  runReconcile: () => Promise<void>,
  queueName: string = SCAN_QUEUE,
): Worker {
  return new Worker(
    queueName,
    async (_job: Job) => {
      await runReconcile();
    },
    { connection, concurrency: 1 },
  );
}
