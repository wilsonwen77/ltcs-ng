import { describe, it, expect, afterAll } from "vitest";
import { FakeClock, MS } from "../src/domain/clock";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { RedisFlagStore } from "../src/runtime/redisFlagStore";
import { reconcileToStore, authoritativeTenantInput } from "../src/runtime/fhir/reconcileToStore";
import type { Flag } from "../src/domain/scheduler/flags";

/**
 * RedisFlagStore 真 Redis 整合（compose 16379、AOF）。Redis 不可達時 self-skip。
 * 驗持久 upsert/resolve/snapshot、createdAt 首見保留、per-tenant 隔離，以及與 reconcileToStore 端到端。
 */
const redisUp = await probeRedis();
const T0 = 1_760_000_000_000;
const mk = (dedupeKey: string, extra: Partial<Flag> = {}): Flag => ({
  dedupeKey, subject: "Patient/9", code: "c", severity: "critical", message: "m", createdAt: T0, ...extra,
});

describe.skipIf(!redisUp)("RedisFlagStore — 真 Redis 持久 FlagSink", () => {
  const connection = createConnection();
  const tenantsUsed: string[] = [];
  const newTenant = () => {
    const t = `T-${process.pid}-${Date.now()}-${tenantsUsed.length}`;
    tenantsUsed.push(t);
    return t;
  };

  afterAll(async () => {
    for (const t of tenantsUsed) await new RedisFlagStore(connection, t).reset().catch(() => {});
    connection.disconnect();
  });

  it("upsert→snapshot 取得 active 告警，欄位正確", async () => {
    const store = new RedisFlagStore(connection, newTenant());
    const r = await store.upsert(mk("license-expiry:X:L1:expiring", { code: "license-expiring" }));
    expect(r.created).toBe(true);
    const snap = await store.snapshot();
    expect(snap).toHaveLength(1);
    expect(snap[0]!.dedupeKey).toBe("license-expiry:X:L1:expiring");
    expect(snap[0]!.code).toBe("license-expiring");
  });

  it("re-upsert 同 key：created:false、createdAt 首見保留、內容刷新", async () => {
    const store = new RedisFlagStore(connection, newTenant());
    await store.upsert(mk("incident-deadline:X:I1:v1:warn", { createdAt: T0, message: "舊" }));
    const r2 = await store.upsert(mk("incident-deadline:X:I1:v1:warn", { createdAt: T0 + 5 * MS.hour, message: "新" }));
    expect(r2.created).toBe(false);
    const snap = await store.snapshot();
    expect(snap[0]!.createdAt).toBe(T0); // 首見保留
    expect(snap[0]!.message).toBe("新"); // 內容刷新
  });

  it("resolve：active→inactive 回 true、snapshot 移除；再 resolve 回 false", async () => {
    const store = new RedisFlagStore(connection, newTenant());
    await store.upsert(mk("incident-deadline:X:I2:v1:overdue"));
    expect(await store.resolve("incident-deadline:X:I2:v1:overdue")).toBe(true);
    expect(await store.snapshot()).toHaveLength(0);
    expect(await store.resolve("incident-deadline:X:I2:v1:overdue")).toBe(false);
  });

  it("並發 resolve：只有一個得 true（SREM 原子，Codex r2/r3）", async () => {
    const store = new RedisFlagStore(connection, newTenant());
    await store.upsert(mk("incident-deadline:X:C:v1:overdue"));
    const [a, b] = await Promise.all([
      store.resolve("incident-deadline:X:C:v1:overdue"),
      store.resolve("incident-deadline:X:C:v1:overdue"),
    ]);
    expect([a, b].sort()).toEqual([false, true]);
    expect(await store.snapshot()).toHaveLength(0);
  });

  it("snapshot fail-closed：active 集有孤兒成員但無對應 hash（索引/hash 不一致）→ 丟（Codex r3）", async () => {
    const t = newTenant();
    const store = new RedisFlagStore(connection, t);
    // 直接注入一個「在 active 集、但沒有對應 hash」的孤兒成員（模擬索引/hash 不一致）。
    await connection.sadd(`ltcs:flags:active:{${encodeURIComponent(t)}}`, "GHOST-NO-HASH");
    await expect(store.snapshot()).rejects.toThrow(/inconsistency/);
  });

  it("per-tenant 隔離：A 寫入，B 的 snapshot 看不到", async () => {
    const ta = newTenant();
    const tb = newTenant();
    await new RedisFlagStore(connection, ta).upsert(mk("license-expiry:X:LA:expiring"));
    expect(await new RedisFlagStore(connection, tb).snapshot()).toHaveLength(0);
    expect(await new RedisFlagStore(connection, ta).snapshot()).toHaveLength(1);
  });

  it("key 編碼防碰撞（Codex Critical）：舊實作會撞的兩組 → 新編碼完全隔離", async () => {
    // Codex 指定的真碰撞對：舊未編碼鍵 (tenant=a,dedupeKey=b}:c) 與 (tenant=a}:b,dedupeKey=c)
    // 都會變成 ltcs:flag:{a}:b}:c 而互撞；新編碼（雙邊 encodeURIComponent）必須分離。
    tenantsUsed.push("a", "a}:b");
    const s1 = new RedisFlagStore(connection, "a");
    const s2 = new RedisFlagStore(connection, "a}:b");
    await s1.reset();
    await s2.reset();
    await s1.upsert(mk("b}:c", { message: "s1" }));
    await s2.upsert(mk("c", { message: "s2" }));
    // 互不污染：各自只看到自己那筆、內容正確。
    const snap1 = await s1.snapshot();
    const snap2 = await s2.snapshot();
    expect(snap1.map((f) => f.dedupeKey)).toEqual(["b}:c"]);
    expect(snap1[0]!.message).toBe("s1");
    expect(snap2.map((f) => f.dedupeKey)).toEqual(["c"]);
    expect(snap2[0]!.message).toBe("s2");
  });

  it("reset glob 安全（Codex r4 Major）：tenant='a*' 的 reset 不得刪到 tenant='abc' 的資料", async () => {
    tenantsUsed.push("a*", "abc");
    const star = new RedisFlagStore(connection, "a*");
    const abc = new RedisFlagStore(connection, "abc");
    await star.reset();
    await abc.reset();
    await star.upsert(mk("k-star"));
    await abc.upsert(mk("k-abc"));
    await star.reset(); // 若 glob 未轉義，'{a*}:*' 會匹配 '{abc}:*' 一併刪除
    expect((await abc.snapshot()).map((f) => f.dedupeKey), "abc 的資料不得被 a* 的 reset 誤刪").toEqual(["k-abc"]);
    expect(await star.snapshot(), "a* 自己的清掉").toHaveLength(0);
  });

  it("reset 清掉 inactive hash（SCAN 全掃，Codex r4）", async () => {
    const t = newTenant();
    const store = new RedisFlagStore(connection, t);
    await store.upsert(mk("k1"));
    await store.resolve("k1"); // hash 變 inactive、仍存在
    await store.reset();
    // reset 後 hash 應被清掉：re-upsert 得 created:true（鍵先前不存在）。
    expect((await store.upsert(mk("k1"))).created).toBe(true);
  });

  it("reconcileToStore 端到端：以 RedisFlagStore 對帳（upsert desired + close-stale 關閉舊）", async () => {
    const tenant = newTenant();
    const store = new RedisFlagStore(connection, tenant);
    // 預置一筆舊 managed 告警（當前 input 已無）→ 應被 close-stale 關閉。
    await store.upsert(mk(`incident-deadline:${tenant}:IOLD:v1:overdue`, { code: "incident-report-overdue" }));
    const clock = new FakeClock(T0);
    const input = authoritativeTenantInput(
      tenant,
      [{ id: "L1", tenant, holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 10 * MS.day }],
      [{ id: "I1", tenant, subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - MS.hour }],
    );
    const rep = await reconcileToStore(clock, { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } }, input, store);
    expect(rep.upserted).toBe(2);
    expect(rep.resolved).toBe(1); // 舊 IOLD 關閉
    const keys = (await store.snapshot()).map((f) => f.dedupeKey).sort();
    expect(keys).toEqual([`incident-deadline:${tenant}:I1:v1:overdue`, `license-expiry:${tenant}:L1:expiring`].sort());
  });
});

if (!redisUp) {
  describe("RedisFlagStore", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
