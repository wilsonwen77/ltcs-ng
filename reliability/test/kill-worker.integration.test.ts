import { describe, it, expect, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { QueueEvents } from "bullmq";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { createOutboxQueue, createDedupedOutboxWorker, enqueueClaim } from "../src/runtime/bullmq/outboxQueue";
import { RedisDedupeStore } from "../src/runtime/bullmq/dedupeStore";

/**
 * Gate#7「可靠性真 store + kill-worker」與 Gate#8「下游只生效一次」實證。
 *
 * 作法：在獨立子行程起一個「處理到一半就卡住」的 BullMQ worker，SIGKILL 硬殺它
 * （不 graceful close、不釋放 job lock），再由本行程的補做 worker 接手。證明：
 *   (before) 殺在「下游生效」之前 → 訊息不丟，補做 worker 補上，效果 = 1 次（at-least-once 送達）。
 *   (after)  效果已 commit 後才殺、job 尚未完成 → 重送經 dedupe isCommitted → 跳過，效果仍 = 1 次。
 *
 * durable store 決策：複用既有 BullMQ/Redis job 狀態作為 durable store（不另開 Postgres 表）。
 * job 一旦入列即落 Redis；worker 當機時 job 停在 active，lock 逾時後被判 stalled 並移回 wait
 * 被接手——這是「worker 當機時訊息不丟」的來源。(注意：這證明 worker 當機不丟，不等於
 * Redis 當機/斷電不丟；後者需 infra 開 AOF/備援，見收據殘留。)
 *
 * Redis 不可達時自動 skip，`npm test` 在無 Redis 機器仍綠。
 */
const redisUp = await probeRedis();

const FIXTURE = fileURLToPath(new URL("fixtures/blocking-worker.ts", import.meta.url));

async function waitFor(fn: () => Promise<boolean>, timeoutMs: number, intervalMs = 150): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

function waitExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    child.once("exit", () => {
      clearTimeout(t);
      resolve(true);
    });
  });
}

describe.skipIf(!redisUp)("kill-worker durability (真 store + 下游 dedupe)", () => {
  const connection = createConnection();
  // 獨立佇列名：與其他並行跑的整合測試檔完全隔離，避免共用 ltcs-outbox 互搶/互清。
  const QNAME = `ltcs-outbox-kill-${process.pid}-${Date.now()}`;
  const queue = createOutboxQueue(connection, QNAME);
  const dedupe = new RedisDedupeStore(connection);
  const children: ChildProcess[] = [];

  function spawnBlockingWorker(env: Record<string, string>): ChildProcess {
    // 直接以 node 的 tsx loader 執行 .ts，無 shell 包裹 → child.pid 即可被硬殺。
    const child = spawn(process.execPath, ["--import", "tsx", FIXTURE], {
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    children.push(child);
    return child;
  }

  afterAll(async () => {
    for (const c of children) {
      if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
    }
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close();
    connection.disconnect();
  });

  async function runKillScenario(mode: "before" | "lease" | "after"): Promise<void> {
    const stamp = `${mode}-${Date.now()}`;
    const key = `CLAIM-KILL-${stamp}`;
    const counterKey = `ltcs:test:effect:${stamp}`;
    const startedKey = `ltcs:test:started:${stamp}`;
    const doneKey = `ltcs:test:done:${stamp}`;

    // 乾淨起點：清掉前次跑留在 Redis 的殘留，確保佇列只有本 run 這一筆。
    await queue.obliterate({ force: true }).catch(() => {});
    await connection.del(counterKey, startedKey, doneKey);
    await dedupe.reset(key);

    // 1) 入列一筆送件（落在 Redis = durable）。
    await enqueueClaim(queue, { idempotencyKey: key, kind: "claim-submission", payload: { amount: 7 } });

    // 2) 起會卡住的 worker。lease 模式用短租約，讓被殺後租約快過期、重送可重新取得。
    const victim = spawnBlockingWorker({
      MODE: mode,
      DEDUPE_KEY: key,
      EFFECT_COUNTER: counterKey,
      STARTED_MARKER: startedKey,
      DONE_MARKER: doneKey,
      // lease 模式：租約需撐過「lock 過期(3s)+stalled 回收」才會讓補做 worker 遇到 busy。
      LEASE_MS: mode === "lease" ? "8000" : "10000",
      QUEUE_NAME: QNAME,
    });

    if (mode === "after") {
      // 等 worker 真的「生效並 commit」完成（DONE_MARKER），並先斷言已生效一次、已持久去重。
      const done = await waitFor(async () => (await connection.exists(doneKey)) === 1, 20_000);
      expect(done, "worker 應已完成下游生效並 commit").toBe(true);
      expect(Number((await connection.get(counterKey)) ?? "0"), "殺之前效果應已生效一次").toBe(1);
      expect(await dedupe.isCommitted(key), "殺之前應已持久記錄去重").toBe(true);
    } else {
      // before/lease：等 worker 接到 job（before 未取租約、lease 已取租約），兩者皆尚未生效。
      const started = await waitFor(async () => (await connection.exists(startedKey)) === 1, 20_000);
      expect(started, "blocking worker 應已接手 job").toBe(true);
      expect(Number((await connection.get(counterKey)) ?? "0"), "殺之前尚未生效").toBe(0);
    }

    // 3) 硬殺 worker，並等它「真的退出」（killed 只代表 signal 已送出）。
    victim.kill("SIGKILL");
    const exited = await waitFor(() => Promise.resolve(victim.exitCode !== null || victim.signalCode !== null), 8_000);
    const exitedEv = exited || (await waitExit(victim, 4_000));
    expect(exitedEv, "被殺 worker 行程應已真正退出").toBe(true);

    // 4) 補做 worker 接手：用與生產相同的 createDedupedOutboxWorker（busy→moveToDelayed 延後重試）。
    //    佇列獨立 + 每案前 obliterate，故不需過濾外來 job。
    const recovered: string[] = [];
    const stalledIds: string[] = [];
    const delayedIds: string[] = [];
    const workerConn = createConnection();
    const eventsConn = createConnection();
    const events = new QueueEvents(QNAME, { connection: eventsConn });
    await events.waitUntilReady();
    events.on("delayed", ({ jobId }) => delayedIds.push(jobId));
    const recovery = createDedupedOutboxWorker(
      workerConn,
      dedupe,
      async () => {
        await connection.incr(counterKey);
      },
      { leaseMs: 10_000, lockDuration: 3000, stalledInterval: 1000, concurrency: 1 },
      QNAME,
    );
    recovery.on("completed", (job) => recovered.push(job.data.idempotencyKey));
    recovery.on("stalled", (id) => stalledIds.push(id));

    try {
      // 5) 被殺 worker 的 job 應經「stalled 回收」回到 wait 並由補做 worker 重新完成（訊息不丟）。
      const reprocessed = await waitFor(async () => recovered.includes(key), 30_000);
      expect(reprocessed, "被殺 worker 的 job 應由補做 worker 重新完成（不丟）").toBe(true);
      expect(stalledIds, "應觀察到該 job 的 stalled 回收事件").toContain(key);

      // lease 案：補做 worker 接手時原租約仍在 → 應觀察到 busy→moveToDelayed（而非過早進 DLQ）。
      if (mode === "lease") {
        expect(delayedIds, "持租約者當機時，補做應走 busy→延後重試（delayed 事件）").toContain(key);
        // busy 的延後不得消耗一般重試額度：完成時 attemptsMade 應仍 ≤ 1（非被多次失敗累加）。
        const j = await queue.getJob(key);
        expect(j?.attemptsMade ?? 99, "busy→moveToDelayed 不應消耗 attemptsMade").toBeLessThanOrEqual(1);
      }

      // 6) 不論殺在生效前/持租約中/生效後，下游「真正生效」只發生一次。
      const count = Number((await connection.get(counterKey)) ?? "0");
      expect(count, `下游效果應只生效一次（mode=${mode}）`).toBe(1);
    } finally {
      await recovery.close();
      await events.close();
      workerConn.disconnect();
      eventsConn.disconnect();
    }
  }

  it("殺在『下游生效前』→ 訊息不丟，補做 worker 補上，效果=1（at-least-once 送達）", async () => {
    await runKillScenario("before");
  }, 60_000);

  it("持租約者當機（取租約後、生效前被殺）→ job 不被當完成，租約過期後重做，效果=1（C-01）", async () => {
    await runKillScenario("lease");
  }, 60_000);

  it("效果已 commit 後才殺、job 未完成 → 重送經 dedupe 跳過，效果仍=1（下游 dedupe）", async () => {
    await runKillScenario("after");
  }, 60_000);
});

if (!redisUp) {
  describe("kill-worker durability", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
