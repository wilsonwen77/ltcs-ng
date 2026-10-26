import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { redisUrl, inspectRedis, probeRedis, decideStartup, type RedisInspection } from "../src/runtime/bullmq/connection";

describe("connection — inspectRedis 對『接受連線但不回指令』不會永遠卡住（整體 deadline）", () => {
  let server: Server;
  const sockets: Socket[] = [];
  const saved = process.env.REDIS_URL;
  afterEach(async () => {
    if (saved === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = saved;
    // 先強制 destroy 殘留 socket，否則 server.close() 會等連線結束而卡住。
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server?.close(() => r()));
  });

  it("假伺服器接受 TCP 但永不回應 → inspectRedis 在逾時內回 reachable:false，不 hang", async () => {
    server = createServer((socket) => {
      sockets.push(socket); // 接受連線，但永不回任何 bytes（模擬壞/卡住的 redis）
    });
    const port: number = await new Promise((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
    process.env.REDIS_URL = `redis://127.0.0.1:${port}`;

    const t0 = Date.now();
    const info = await inspectRedis(300);
    const elapsed = Date.now() - t0;
    expect(info.reachable, "不回指令應判定不可達").toBe(false);
    expect(elapsed, "不得永遠卡住（應於逾時附近返回）").toBeLessThan(3000);
  }, 10_000);
});

describe("connection — decideStartup 啟動守門（純函式、三分支回歸）", () => {
  const U = "redis://127.0.0.1:16379";
  const base: RedisInspection = { reachable: true, version: "7.4.0", major: 7, bullmqCompatible: true, aofEnabled: true };

  it("不可達 → reject", () => {
    const d = decideStartup({ reachable: false, bullmqCompatible: false, aofEnabled: false, error: "ECONNREFUSED" }, U);
    expect(d.action).toBe("reject");
    expect(d.reason).toContain("not reachable");
  });

  it("版本 < 5（原生 6379 v3.0.504）→ reject，訊息提示連 16379", () => {
    const d = decideStartup({ reachable: true, version: "3.0.504", major: 3, bullmqCompatible: false, aofEnabled: false, tcpPort: "6379" }, "redis://127.0.0.1:6379");
    expect(d.action).toBe("reject");
    expect(d.reason).toContain("16379");
  });

  it("可用但 AOF 未開 → ok + warn（不拒啟）", () => {
    const d = decideStartup({ ...base, aofEnabled: false }, U);
    expect(d.action).toBe("ok");
    expect(d.warn).toContain("appendonly");
  });

  it("可用且 AOF 已開 → ok、無 warn", () => {
    const d = decideStartup(base, U);
    expect(d.action).toBe("ok");
    expect(d.warn).toBeUndefined();
  });
});

describe("connection — 預設指向 16379（避免誤打原生無 AOF 的 6379）", () => {
  const saved = process.env.REDIS_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = saved;
  });

  it("未設 REDIS_URL → 預設 docker 的 16379（非 6379 原生壞 redis）", () => {
    delete process.env.REDIS_URL;
    expect(redisUrl()).toBe("redis://127.0.0.1:16379");
  });

  it("有設 REDIS_URL → 用設定值（部署可覆寫）", () => {
    process.env.REDIS_URL = "redis://redis.prod.example:6380";
    expect(redisUrl()).toBe("redis://redis.prod.example:6380");
  });
});

/** 整合：連 16379（或 REDIS_URL）實查版本/AOF。Redis 不可達時 self-skip。 */
const reachable = (await inspectRedis()).reachable;

describe.skipIf(!reachable)("connection — inspectRedis 實查（Redis 可達時）", () => {
  it("回報 reachable + bullmqCompatible(>=5) + 版本/AOF 欄位", async () => {
    const info = await inspectRedis();
    expect(info.reachable).toBe(true);
    expect(info.bullmqCompatible, `Redis v${info.version} 應 >= 5（BullMQ 需求）`).toBe(true);
    expect(typeof info.aofEnabled).toBe("boolean"); // AOF 由 infra 決定，這裡只確認有查到
    expect(info.major).toBeGreaterThanOrEqual(5);
    // probeRedis 與 inspectRedis 一致。
    expect(await probeRedis()).toBe(true);
  });
});

if (!reachable) {
  describe("connection inspectRedis", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
