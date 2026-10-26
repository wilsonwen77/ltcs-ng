import { describe, it, expect, afterAll } from "vitest";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { createOutboxQueue, createOutboxWorker, enqueueClaim } from "../src/runtime/bullmq/outboxQueue";

/**
 * Real BullMQ + Redis transport check. Self-skips when Redis is unreachable so
 * `npm test` stays green on machines without Redis. Proves the transport-level
 * idempotency (jobId = idempotencyKey) that backs the outbox in production.
 */
const redisUp = await probeRedis();

describe.skipIf(!redisUp)("BullMQ + Redis (REDIS_URL, 預設 16379) — real transport", () => {
  const connection = createConnection();
  // 獨立隨機佇列名：絕不碰正式預設佇列 ltcs-outbox（避免 REDIS_URL 指錯時 obliterate 真工作）。
  const QNAME = `ltcs-outbox-int-${process.pid}-${Date.now()}`;
  const queue = createOutboxQueue(connection, QNAME);

  afterAll(async () => {
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    connection.disconnect();
  });

  it("相同 idempotencyKey 的 job 只被 worker 處理一次（jobId 去重）", async () => {
    const processed: string[] = [];
    const worker = createOutboxWorker(connection, async (data) => {
      processed.push(data.idempotencyKey);
    }, {}, QNAME);

    const key = `CLAIM-INT-${Date.now()}`;
    await enqueueClaim(queue, { idempotencyKey: key, kind: "claim-submission", payload: { amount: 1 } });
    // Second add with the same jobId is ignored by BullMQ.
    await enqueueClaim(queue, { idempotencyKey: key, kind: "claim-submission", payload: { amount: 1 } });

    // Wait for the worker to drain.
    await new Promise((r) => setTimeout(r, 1200));
    await worker.close();

    expect(processed.filter((k) => k === key)).toHaveLength(1);
  });
});

if (!redisUp) {
  // Surface the skip reason in the test output without failing the suite.
  describe("BullMQ integration", () => {
    it.skip("skipped: Redis not reachable (預設 16379 / REDIS_URL)", () => {});
  });
}
