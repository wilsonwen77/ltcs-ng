import { describe, it, expect, afterAll } from "vitest";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { createOutboxQueue, enqueueClaim } from "../src/runtime/bullmq/outboxQueue";

/**
 * Gate#7 直接實證（控制中樞複核點 2）：enqueue 的 job 存在於【外部 Redis、跨連線可見】，
 * 不只在發送端那個 Node process 的記憶體裡。做法：入列一筆後【完全不起 worker】，用 raw
 * Redis 指令查 BullMQ 的 key（job hash + wait 集），再【另開一條全新連線】仍查得到。
 *
 * 範圍界定（不 overclaim）：
 *  - 本測試證「job 在 Redis、跨連線可見、非單一 process 記憶體」；
 *  - 「新連線」不等於「新 process」，「在 Redis」也不等於「已 fsync 落磁碟」；
 *  - 「Redis 重啟/斷電後仍在（AOF 落盤）」由另一項 AOF 重啟實證負責（見 VERIFY / aof-proof）。
 *  - kill-worker 測試則證「worker 當機不丟（stalled 回收）」，三者互補。
 *
 * Redis 不可達時自動 skip。
 */
const redisUp = await probeRedis();

describe.skipIf(!redisUp)("durable store — job 真的落在 Redis（非 process 記憶體）", () => {
  const connection = createConnection();
  const QNAME = `ltcs-outbox-durable-${process.pid}-${Date.now()}`;
  const queue = createOutboxQueue(connection, QNAME);

  afterAll(async () => {
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    connection.disconnect();
  });

  it("入列後【不起 worker】，job hash 與 wait 集都在 Redis，且斷線重連仍在", async () => {
    await queue.obliterate({ force: true }).catch(() => {});
    const key = `CLAIM-DURABLE-${Date.now()}`;
    await enqueueClaim(queue, { idempotencyKey: key, kind: "claim-submission", payload: { amount: 99 } });

    // 直接查 Redis keyspace（不透過任何 in-memory 結構）。
    const probe = createConnection();
    try {
      // 1) BullMQ 的 job hash 存在：bull:<queue>:<jobId>
      expect(await probe.exists(`bull:${QNAME}:${key}`), "job hash 應落在 Redis").toBe(1);
      // 2) 無 worker 時 job 在 wait 集，且 jobId = idempotencyKey（傳輸層冪等）。
      const waiting = await probe.lrange(`bull:${QNAME}:wait`, 0, -1);
      expect(waiting, "job 應在 Redis wait 集等待（無 worker 也 durable）").toContain(key);
      // 3) payload 存在 job hash 裡（在 Redis、非單一 process 記憶體）。
      const data = await probe.hget(`bull:${QNAME}:${key}`, "data");
      expect(data && JSON.parse(data).idempotencyKey).toBe(key);
    } finally {
      probe.disconnect();
    }

    // 4) 另開全新連線（模擬「換個 process 來看」）仍查得到 → 真持久、非本連線記憶體。
    const fresh = createConnection();
    try {
      const job = await (createOutboxQueue(fresh, QNAME)).getJob(key);
      expect(job, "新連線仍能取回同一 job").toBeTruthy();
      expect(await job!.getState(), "無 worker 時應維持 waiting").toBe("waiting");
    } finally {
      fresh.disconnect();
    }
  });
});

if (!redisUp) {
  describe("durable store", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
