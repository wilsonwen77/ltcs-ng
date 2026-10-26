import { describe, it, expect, afterAll } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { tenantLockKey } from "../src/runtime/distributedLock";

/**
 * 跨 process 分散式鎖的【真·雙 process 併發】實證（真 Redis，self-skip）。
 * 兩個真 child process 同時搶【同一租戶】鎖；以 barrier(START_AT) 強制同一瞬間進臨界區，用 Redis 計數器量
 * 「同時在臨界區的最大併發數 maxInflight」：有鎖＝1（互斥），deny-proof 無鎖＝2（競態重現）。
 */
const redisUp = await probeRedis();
const CHILD = fileURLToPath(new URL("./fixtures/lock-race-child.mts", import.meta.url));

function runChild(extraEnv: Record<string, string>): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    // shell:true 為跨平台解析 npx（Windows 需 .cmd）；所有 arg 皆【固定字串常數、無外部輸入】→ 無注入面
    //（DEP0190 僅針對「把未逸出的動態 arg 交給 shell」的風險，此處不適用）。
    const child = spawn("npx", ["tsx", CHILD], {
      env: { ...process.env, ...extraEnv },
      shell: true,
    });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (out += String(d)));
    child.on("close", (code) => resolve({ code, out }));
  });
}

describe.skipIf(!redisUp)("分散式鎖：真·雙 process 併發（真 Redis）", () => {
  const redis = createConnection();
  const stamp = `${process.pid}-${Date.now()}`;

  afterAll(() => {
    redis.disconnect();
  });

  async function race(useLock: "0" | "1") {
    const TENANT = `LOCK-${useLock}-${stamp}`;
    const INFLIGHT_KEY = `t:lock:inflight:${useLock}:${stamp}`;
    const MAXSEEN_KEY = `t:lock:maxseen:${useLock}:${stamp}`;
    const LOCK_PREFIX = `t:lock:prefix:${useLock}:${stamp}`;
    await redis.del(INFLIGHT_KEY, MAXSEEN_KEY, tenantLockKey(TENANT, LOCK_PREFIX));
    const START_AT = String(Date.now() + 5000); // 給 tsx 冷啟動足夠餘裕，兩 child 同到 barrier
    const env = { TENANT, LOCK_PREFIX, INFLIGHT_KEY, MAXSEEN_KEY, HOLD_MS: "1200", START_AT, USE_LOCK: useLock };
    const [a, b] = await Promise.all([runChild(env), runChild(env)]);
    const maxseen = Number((await redis.get(MAXSEEN_KEY)) ?? "0");
    const inflight = Number((await redis.get(INFLIGHT_KEY)) ?? "0");
    const rans = [a.out, b.out].filter((o) => /RESULT ran=true/.test(o)).length;
    await redis.del(INFLIGHT_KEY, MAXSEEN_KEY, tenantLockKey(TENANT, LOCK_PREFIX));
    return { a, b, maxseen, inflight, rans };
  }

  it("有鎖：同租戶雙 process 併發 → 最大併發=1（互斥），僅一個得鎖執行、另一個 skip", async () => {
    const r = await race("1");
    expect(r.a.code).toBe(0);
    expect(r.b.code).toBe(0);
    expect(r.maxseen).toBe(1); // 🔴 互斥核心：任何瞬間臨界區至多一個 process
    expect(r.inflight).toBe(0); // 收尾乾淨
    expect(r.rans).toBe(1); // 一個得鎖執行、另一個取不到鎖→skip（非阻塞）
  }, 60_000);

  it("deny-proof 無鎖：同租戶雙 process 併發 → 最大併發=2（競態重現，證上案的鎖真的擋住併發）", async () => {
    const r = await race("0");
    expect(r.a.code).toBe(0);
    expect(r.b.code).toBe(0);
    expect(r.maxseen).toBe(2); // 無鎖 → 兩 process 同時進臨界區
    expect(r.rans).toBe(2);
  }, 60_000);
});

if (!redisUp) {
  describe("分散式鎖", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
