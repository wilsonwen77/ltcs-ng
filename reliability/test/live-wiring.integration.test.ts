import { describe, it, expect, afterAll } from "vitest";
import { FakeClock, MS } from "../src/domain/clock";
import { createConnection, probeRedis } from "../src/runtime/bullmq/connection";
import { RedisFlagStore } from "../src/runtime/redisFlagStore";
import { reconcileAllTenants, inMemoryTenantReader } from "../src/runtime/liveReconcile";
import { reconcileScanOnce } from "../src/runtime/index";
import { createScanQueue, createScanWorker, SCAN_JOB } from "../src/runtime/bullmq/schedulerQueue";
import type { AsyncFlagStore } from "../src/runtime/fhir/fhirFlagSink";
import type { Flag } from "../src/domain/scheduler/flags";
import type { LicenseRecord } from "../src/domain/scheduler/licenseExpiryScan";
import type { IncidentRecord } from "../src/domain/scheduler/incidentDeadlineScan";

/**
 * RF-1：live 佈線 single-process 整合——真 reader（明示租戶 registry + per-tenant 完整讀取）+
 * per-tenant 迴圈 + RedisFlagStore（持久）接通；per-tenant 隔離、重掃 idempotent、close-stale、
 * 零 records 租戶仍 close-stale、單租戶失敗不中斷其他。Redis 不可達自動 skip。
 */
const redisUp = await probeRedis();
const T0 = 1_760_000_000_000;
const CFG = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

describe.skipIf(!redisUp)("RF-1 live 佈線：reconcileAllTenants + RedisFlagStore（真 Redis）", () => {
  const connection = createConnection();
  const stamp = `${process.pid}-${Date.now()}`;
  const tA = `LW-A-${stamp}`;
  const tB = `LW-B-${stamp}`;
  const tZ = `LW-Z-${stamp}`;
  const makeStore = (tenant: string) => new RedisFlagStore(connection, tenant);

  // 常駐陰性對照用的【壞】store：與 RedisFlagStore 完全相同，唯一差別是 active SET 不做租戶限定（全域）。
  // 僅覆寫 protected activeSetKey()；flagKey 仍租戶限定。用來證明「拿掉租戶限定會真的跨租戶誤關」。
  const NEG_GLOBAL_SET = `ltcs:flags:active:GLOBAL-NEGCTRL-${stamp}`;
  class GlobalSetStore extends RedisFlagStore {
    protected activeSetKey(): string {
      return NEG_GLOBAL_SET;
    }
  }

  afterAll(async () => {
    for (const t of [tA, tB, tZ]) await makeStore(t).reset().catch(() => {});
    await connection.del(NEG_GLOBAL_SET).catch(() => {});
    connection.disconnect();
  });

  it("兩租戶各自 reconcile 落 RedisFlagStore、互相隔離、重掃 idempotent", async () => {
    const licenses: LicenseRecord[] = [
      { id: "LA", tenant: tA, holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 10 * MS.day },
      { id: "LB", tenant: tB, holderRef: "Practitioner/2", licenseType: "x", expiresAt: T0 + 5 * MS.day },
    ];
    const incidents: IncidentRecord[] = [
      { id: "IA", tenant: tA, subjectRef: "Patient/1", category: "x", occurredAt: T0, legalDeadlineAt: T0 - MS.hour },
    ];
    const reader = inMemoryTenantReader([tA, tB], licenses, incidents);
    const clock = new FakeClock(T0);
    await makeStore(tA).reset();
    await makeStore(tB).reset();

    const { reports } = await reconcileAllTenants(clock, CFG, reader, makeStore);
    expect(reports.get(tA)!.upserted).toBe(2);
    expect(reports.get(tB)!.upserted).toBe(1);

    const snapA = (await makeStore(tA).snapshot()).map((f) => f.dedupeKey).sort();
    const snapB = (await makeStore(tB).snapshot()).map((f) => f.dedupeKey).sort();
    expect(snapA).toEqual([`incident-deadline:${tA}:IA:v1:overdue`, `license-expiry:${tA}:LA:expiring`].sort());
    expect(snapB).toEqual([`license-expiry:${tB}:LB:expiring`]);
    expect(snapA.some((k) => k.includes(tB))).toBe(false);
    expect(snapB.some((k) => k.includes(tA))).toBe(false);

    const { reports: reports2 } = await reconcileAllTenants(clock, CFG, reader, makeStore);
    expect(reports2.get(tA)!.resolved).toBe(0);
    expect(reports2.get(tB)!.resolved).toBe(0);
    expect(await makeStore(tA).snapshot()).toHaveLength(2);
  });

  it("零 records 租戶仍被 reconcile → close-stale 關閉其舊告警（Codex Major：registry 含零 records 租戶）", async () => {
    const store = makeStore(tZ);
    await store.reset();
    // 預置一筆舊告警（當前 reader 已無該租戶任何 record）。
    await store.upsert({ dedupeKey: `incident-deadline:${tZ}:OLD:v1:overdue`, subject: "P/9", code: "incident-report-overdue", severity: "critical", message: "old", createdAt: T0 });
    // reader：registry 含 tZ，但 recordsFor(tZ) 為空。
    const reader = inMemoryTenantReader([tZ], [], []);
    const { reports } = await reconcileAllTenants(new FakeClock(T0), CFG, reader, makeStore);
    expect(reports.get(tZ)!.resolved).toBe(1); // 舊告警被關
    expect(await store.snapshot()).toHaveLength(0);
  });

  it("單租戶失敗不中斷其他租戶 + 標準 AggregateError 契約（Codex Major B）", async () => {
    await makeStore(tB).reset();
    const failing: AsyncFlagStore = {
      tenant: tA,
      upsert: async () => ({ created: true }),
      resolve: async () => false,
      snapshot: async (): Promise<Flag[]> => {
        throw new Error("boom-A");
      },
    };
    const makeMixed = (t: string): AsyncFlagStore => (t === tA ? failing : makeStore(t));
    const reader = inMemoryTenantReader(
      [tA, tB],
      [{ id: "LB", tenant: tB, holderRef: "P/2", licenseType: "x", expiresAt: T0 + 5 * MS.day }],
      [],
    );
    // A 失敗 → 整輪拋【標準 AggregateError】，但 B 仍被 reconcile（flag 有落、report 仍在）。
    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, makeMixed).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect((err.errors as Error[]).some((e) => /boom-A/.test(e.message))).toBe(true); // native .errors 陣列
    expect((err.tenantErrors as Map<string, Error>).get(tA)!.message).toMatch(/boom-A/); // per-tenant 精確對應
    expect((err.tenantErrors as Map<string, Error>).has(tB)).toBe(false); // B 未失敗
    expect((err.reports as Map<string, unknown>).get(tB)).toBeDefined(); // B 成功 report 仍在
    expect((await makeStore(tB).snapshot()).map((f) => f.dedupeKey)).toEqual([`license-expiry:${tB}:LB:expiring`]);
  });

  it("兩租戶皆失敗 → AggregateError.errors 收兩筆、reports 空", async () => {
    const boom = (t: string): AsyncFlagStore => ({
      tenant: t,
      upsert: async () => ({ created: true }),
      resolve: async () => false,
      snapshot: async (): Promise<Flag[]> => {
        throw new Error(`boom-${t}`);
      },
    });
    const reader = inMemoryTenantReader([tA, tB], [], []);
    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, boom).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect(err.errors as Error[]).toHaveLength(2);
    expect((err.tenantErrors as Map<string, Error>).size).toBe(2);
    expect((err.reports as Map<string, unknown>).size).toBe(0);
  });

  it("runtime 正向接線：reconcileScanOnce 把 flag 寫進 RedisFlagStore（sink 退回 in-memory 會變紅）（Codex Major）", async () => {
    await makeStore(tA).reset();
    const reader = inMemoryTenantReader(
      [tA],
      [{ id: "LW", tenant: tA, holderRef: "Practitioner/9", licenseType: "x", expiresAt: T0 + 10 * MS.day }],
      [],
    );
    // 跑的是 runtime scan worker 的【同一個】正向接線入口（index.ts 匯出）。
    const { reports } = await reconcileScanOnce(connection, reader, CFG, new FakeClock(T0));
    expect(reports.get(tA)!.upserted).toBe(1);
    // 關鍵鎖：另開一個全新 RedisFlagStore 讀 —— 證明 reconcileScanOnce 真把 flag 寫進【Redis 持久 sink】，
    // 而非某個 in-memory store。若 index.ts 把 sink 退回 InMemoryFlagStore，這個另開 store 讀到空 → 本案變紅。
    const fresh = new RedisFlagStore(connection, tA);
    expect((await fresh.snapshot()).map((f) => f.dedupeKey)).toEqual([`license-expiry:${tA}:LW:expiring`]);
  });

  it("紅線安全：A 租戶 reconcile 的 close-stale【絕不】關閉同一 Redis 內 B 租戶的告警——A/B【同一 dedupeKey】跨租戶碰撞（Codex r1 指正：同鍵才真測租戶 SET 隔離）", async () => {
    const storeA = makeStore(tA);
    const storeB = makeStore(tB);
    await storeA.reset();
    await storeB.reset();
    // 關鍵：A 與 B 用【完全相同】的 managed dedupeKey（跨租戶同鍵碰撞）。正確碼下兩者落在不同租戶鍵空間
    // （flagKey/activeSetKey 皆含 {enc(tenant)}）→ 互不干擾。若把 activeSetKey() 的租戶限定拿掉改全域共享
    // SET，A 的 resolve 會 SREM 掉共享 SET 內 B 也在用的同一成員 → B 被誤關（真跨租戶外溢，而非 snapshot 拋錯）。
    const SHARED_KEY = "license-expiry:SHARED-DUP:expiring";
    const bFlag: Flag = { dedupeKey: SHARED_KEY, subject: "Practitioner/2", code: "license-expiry", severity: "warning", message: "b-keep", createdAt: T0 };
    await storeB.upsert(bFlag);
    // A：同一 dedupeKey 的【舊】告警，且 A 當前 records 全空 → A 的 close-stale 會關閉 A 自己這筆。
    await storeA.upsert({ dedupeKey: SHARED_KEY, subject: "Practitioner/1", code: "license-expiry", severity: "warning", message: "a-old", createdAt: T0 });

    // 只 reconcile A（空 records）。
    const reader = inMemoryTenantReader([tA], [], []);
    const { reports } = await reconcileAllTenants(new FakeClock(T0), CFG, reader, makeStore);

    expect(reports.get(tA)!.resolved).toBe(1); // A 自己那筆被關（close-stale 正常運作）
    expect(await storeA.snapshot()).toHaveLength(0); // A 清空
    // 🔴 紅線斷言：B 的同鍵告警一筆未動（跨租戶 close-stale 零外溢）。
    expect((await storeB.snapshot()).map((f) => f.dedupeKey)).toEqual([SHARED_KEY]);
    expect((await storeB.snapshot())[0]!.message).toBe("b-keep");
  });

  it("陰性對照【常駐】：若 active SET 非租戶限定（GlobalSetStore），同情境下 A reconcile【會】誤關 B → 證上一案的斷言真能抓到跨租戶外溢", async () => {
    // 與上一案【完全相同】情境，唯一差別：makeStore 改回傳【壞】store（active SET 全域、非租戶限定）。
    await connection.del(NEG_GLOBAL_SET);
    const makeBroken = (t: string) => new GlobalSetStore(connection, t);
    const broA = makeBroken(tA);
    const broB = makeBroken(tB);
    await broA.reset();
    await broB.reset();
    // 註：GlobalSetStore 覆寫了 activeSetKey() → 上面兩個 reset() 其實已 del 掉 NEG_GLOBAL_SET（flag HASH 仍以
    //     private flagKey 租戶限定清除）。此處再 del 僅為保險（冗餘、無害），確保壞 store 起點乾淨。
    await connection.del(NEG_GLOBAL_SET);
    const SHARED_KEY = "license-expiry:SHARED-DUP:expiring";
    await broB.upsert({ dedupeKey: SHARED_KEY, subject: "P/2", code: "license-expiry", severity: "warning", message: "b-keep", createdAt: T0 });
    await broA.upsert({ dedupeKey: SHARED_KEY, subject: "P/1", code: "license-expiry", severity: "warning", message: "a-old", createdAt: T0 });

    const reader = inMemoryTenantReader([tA], [], []);
    const { reports } = await reconcileAllTenants(new FakeClock(T0), CFG, reader, makeBroken);

    expect(reports.get(tA)!.resolved).toBe(1); // A resolve 了（SREM 全域 SET 成員）
    // 🔴 證明外溢：B 的告警【被誤關】——全域 SET 成員被 A 的 resolve 移除，B.snapshot() 讀到空。
    //    （B 的 flag HASH 其實還在、仍 active，但它在產品面上已從 active 索引消失＝等同被關。）
    expect(await broB.snapshot()).toHaveLength(0);
    // 對照：換成【真】RedisFlagStore 同情境，B 不會被誤關（即上一案）。兩案並存＝完整陰性對照，`npm test` 可重播。
    await connection.del(NEG_GLOBAL_SET);
  });

  it("真 BullMQ 端到端：指定 scan job 經真 Worker → reconcileScanOnce → RedisFlagStore 落新告警並 close-stale 舊告警（Codex Major：綁定 jobId、隔離 queue，證效果來自本 job）", async () => {
    const tenant = `E2E-${stamp}`;
    const store = new RedisFlagStore(connection, tenant);
    await store.reset();
    // 預置一筆【舊】managed 告警（當前 records 不含它 → 應被 close-stale 關），並由 reader 提供一筆新 license（應被 upsert）。
    await store.upsert({ dedupeKey: `license-expiry:${tenant}:OLD:expiring`, subject: "Practitioner/0", code: "license-expiry", severity: "warning", message: "stale", createdAt: T0 });
    const reader = inMemoryTenantReader(
      [tenant],
      [{ id: "NEW", tenant, holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 10 * MS.day }],
      [],
    );
    const EXPECTED = [`license-expiry:${tenant}:NEW:expiring`];

    // Codex Major 修正：用【正式 factory】createScanQueue/createScanWorker 搭【隔離 queue】（唯一名，不碰共用
    // canonical SCAN_QUEUE → 無既有 waiting/repeat job 互擾、不搶正式 repeat job；此 queue 只有本 job，效果可歸因）。
    // worker body＝正式接線入口 reconcileScanOnce（＝index.ts scan worker 的實際內容）。
    const qName = `ltcs-reliability-scan-e2e-${stamp}`;
    const jobId = `e2e-${stamp}`;
    const scanQueue = createScanQueue(connection, qName);
    const worker = createScanWorker(connection, async () => {
      await reconcileScanOnce(connection, reader, CFG, new FakeClock(T0));
    }, qName);
    await worker.waitUntilReady();
    try {
      await scanQueue.add(SCAN_JOB, {}, { jobId });
      // 隔離 queue 上只有本 job → 以「最終效果輪詢」作端到端斷言（15s deadline）：等該租戶 active 集＝EXPECTED。
      // 效果只可能由 worker 處理本 job→reconcileScanOnce 產生（deny-proof：worker 改 noop → 15s 未收斂 → 下方斷言轉紅）。
      let got: string[] = [];
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        got = (await new RedisFlagStore(connection, tenant).snapshot()).map((f) => f.dedupeKey).sort();
        if (got.length === EXPECTED.length && got.every((k, i) => k === EXPECTED[i])) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(got).toEqual(EXPECTED); // 新告警 upsert 成功
      expect(got).not.toContain(`license-expiry:${tenant}:OLD:expiring`); // 舊 managed 告警被 close-stale 關
    } finally {
      await worker.close();
      await scanQueue.obliterate({ force: true }).catch(() => {});
      await scanQueue.close();
      await store.reset();
    }
  }, 30_000);
});

if (!redisUp) {
  describe("RF-1 live 佈線", () => {
    it.skip("skipped: Redis not reachable", () => {});
  });
}
