import { describe, it, expect } from "vitest";
import { FakeClock, MS } from "../src/domain/clock";
import type { Flag } from "../src/domain/scheduler/flags";
import type { AsyncFlagStore } from "../src/runtime/fhir/fhirFlagSink";
import { reconcileToStore, authoritativeTenantInput } from "../src/runtime/fhir/reconcileToStore";

const T0 = 1_760_000_000_000;
const CFG = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

/** 假的持久 store：active flags in Map；可預置、可令 snapshot 失敗（模擬 fail-closed 503）。 */
class FakeStore implements AsyncFlagStore {
  readonly tenant: string;
  active = new Map<string, Flag>();
  upserts: string[] = [];
  resolves: string[] = [];
  snapshotThrows = false;
  snapshotDelayMs = 0;
  inFlight = 0;
  maxInFlight = 0;

  constructor(tenant = "A") {
    this.tenant = tenant;
  }

  async upsert(f: Flag): Promise<{ created: boolean }> {
    const created = !this.active.has(f.dedupeKey);
    this.active.set(f.dedupeKey, f);
    this.upserts.push(f.dedupeKey);
    return { created };
  }
  async resolve(k: string): Promise<boolean> {
    this.resolves.push(k);
    return this.active.delete(k);
  }
  async snapshot(): Promise<Flag[]> {
    if (this.snapshotThrows) throw new Error("HTTP 503: snapshot incomplete (fail-closed)");
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.snapshotDelayMs) await new Promise((r) => setTimeout(r, this.snapshotDelayMs));
      return [...this.active.values()];
    } finally {
      this.inFlight -= 1;
    }
  }
}

const mkFlag = (dedupeKey: string): Flag => ({ dedupeKey, subject: "s", code: "c", severity: "critical", message: "m", createdAt: T0 });

describe("reconcileToStore — 以持久 store 對帳（upsert desired + close-stale by snapshot）", () => {
  it("upsert 當前該存在的告警；關閉快照中不在 active 集的 managed 舊告警", async () => {
    const clock = new FakeClock(T0);
    const store = new FakeStore();
    // 預置一筆過時的 managed 告警（當前 input 已無此意外）→ 應被 close-stale 關閉。
    const staleKey = "incident-deadline:A:IOLD:v1:overdue";
    store.active.set(staleKey, mkFlag(staleKey));

    const input = {
      licenses: [{ id: "L1", tenant: "A", holderRef: "Practitioner/1", licenseType: "x", expiresAt: T0 + 10 * MS.day }],
      incidents: [{ id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour }],
    };

    const rep = await reconcileToStore(clock, CFG, authoritativeTenantInput("A", input.licenses, input.incidents), store);

    // 當前該存在：license-expiring L1 + incident-overdue I1 = 2，皆 upsert。
    expect(rep.upserted).toBe(2);
    expect(store.upserts.sort()).toEqual(["incident-deadline:A:I1:v1:overdue", "license-expiry:A:L1:expiring"].sort());
    // 舊的 IOLD 不在 active 集 → 關閉。
    expect(rep.resolved).toBe(1);
    expect(store.resolves).toEqual([staleKey]);
    expect(store.active.has(staleKey)).toBe(false);
    // 不誤關當前有效告警。
    expect(store.active.has("incident-deadline:A:I1:v1:overdue")).toBe(true);
    expect(store.active.has("license-expiry:A:L1:expiring")).toBe(true);
  });

  it("非本模組命名空間的 flag 不被 close-stale 誤關", async () => {
    const clock = new FakeClock(T0);
    const store = new FakeStore();
    store.active.set("other-module:X:1", mkFlag("other-module:X:1"));
    const rep = await reconcileToStore(clock, CFG, authoritativeTenantInput("A", [], []), store);
    expect(rep.resolved).toBe(0);
    expect(store.active.has("other-module:X:1")).toBe(true);
  });

  it("fail-closed：snapshot 失敗（503）→ 寫入前整體中止、零 upsert/零 resolve（snapshot-first）", async () => {
    const clock = new FakeClock(T0);
    const store = new FakeStore();
    store.snapshotThrows = true;
    store.active.set("incident-deadline:A:IOLD:v1:overdue", mkFlag("incident-deadline:A:IOLD:v1:overdue"));
    const input = {
      licenses: [],
      incidents: [{ id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour }],
    };
    await expect(reconcileToStore(clock, CFG, authoritativeTenantInput("A", input.licenses, input.incidents), store)).rejects.toThrow(/503/);
    // snapshot-first：snapshot 失敗在【任何 upsert 之前】中止 → upsert/resolve 皆未發生（最 fail-closed）。
    expect(store.upserts).toHaveLength(0);
    expect(store.resolves).toHaveLength(0);
  });

  it("per-tenant 程式強制①：factory 擋混租 records（input 混入他租戶 → 建構即丟）", () => {
    expect(() =>
      authoritativeTenantInput("A", [], [
        { id: "IB", tenant: "B", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour },
      ]),
    ).toThrow(/tenant/);
  });

  it("per-tenant 程式強制②：store.tenant ≠ input.tenant（A-token sink 配 B input）→ 寫入前丟錯、store 零寫入", async () => {
    const clock = new FakeClock(T0);
    const storeA = new FakeStore("A"); // 綁 A token 的 sink
    const inputB = authoritativeTenantInput("B", [], [
      { id: "IB", tenant: "B", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour },
    ]);
    await expect(reconcileToStore(clock, CFG, inputB, storeA)).rejects.toThrow(/store\.tenant/);
    expect(storeA.upserts).toHaveLength(0); // 絕不以 A 身分寫 B 的資料
    expect(storeA.resolves).toHaveLength(0);
  });

  it("per-tenant 程式強制③：branded input 經 spread 混入他租戶 records → 邊界逐筆重驗擋下、零寫入", async () => {
    const clock = new FakeClock(T0);
    const storeA = new FakeStore("A");
    // 合法 A 權威輸入，經 spread 把 incidents 換成自有 tenant=B 的 records（外層 tenant 仍 A）。
    const authA = authoritativeTenantInput("A", [], []);
    const forged = {
      ...authA,
      incidents: [{ id: "IB", tenant: "B", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour }],
    } as typeof authA;
    await expect(reconcileToStore(clock, CFG, forged, storeA)).rejects.toThrow(/tenant=B ≠ store\.tenant=A/);
    expect(storeA.upserts).toHaveLength(0);
    expect(storeA.resolves).toHaveLength(0);
  });

  it("per-tenant 程式強制④：record 的 tenant 只在【原型鏈】（無自有 tenant、原型污染型）→ 拒、零寫入", async () => {
    const clock = new FakeClock(T0);
    const storeA = new FakeStore("A");
    // tenant 僅存在於原型（繼承讀到 'A'），record 自身無 own tenant；實為 B 內容偽裝成 A。
    const proto = { tenant: "A" };
    const inherited = Object.assign(Object.create(proto), {
      id: "IB", subjectRef: "Patient/B", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1 * MS.hour,
    });
    expect(Object.hasOwn(inherited, "tenant")).toBe(false); // 前提：tenant 非自有
    const authA = authoritativeTenantInput("A", [], []);
    const forged = { ...authA, incidents: [inherited] } as typeof authA;
    await expect(reconcileToStore(clock, CFG, forged, storeA)).rejects.toThrow(/own .*string 'tenant'/);
    expect(storeA.upserts).toHaveLength(0);
    expect(storeA.resolves).toHaveLength(0);
  });

  it("原型污染防護②：reportedAt 僅在原型（污染型）→ null-proto 副本忽略繼承 → 真逾期仍被標 overdue（不漏報）", async () => {
    const clock = new FakeClock(T0);
    const storeA = new FakeStore("A");
    // 真逾期（legalDeadlineAt 過去）、自身【無】own reportedAt，但原型上有 reportedAt（模擬污染）。
    const proto = { reportedAt: T0 - 30 * MS.minute };
    const inc = Object.assign(Object.create(proto), {
      id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0 - 2 * MS.hour, legalDeadlineAt: T0 - 1 * MS.hour,
    });
    expect(Object.hasOwn(inc, "reportedAt")).toBe(false); // 前提：reportedAt 非自有
    const authA = authoritativeTenantInput("A", [], []);
    const forged = { ...authA, incidents: [inc] } as typeof authA;
    const rep = await reconcileToStore(clock, CFG, forged, storeA);
    // null-proto 副本不繼承 reportedAt → scan 視為未通報 → 逾期 → upsert overdue（若繼承 reportedAt 會誤判已通報漏報）。
    expect(storeA.upserts).toContain("incident-deadline:A:I1:v1:overdue");
    expect(rep.upserted).toBe(1);
  });

  it("輸入外殼硬化①：licenses/incidents 只在原型鏈（非自有陣列）→ 拒、零寫入", async () => {
    const clock = new FakeClock(T0);
    const storeA = new FakeStore("A");
    // 集合在原型、外殼只有 own tenant/complete → 應被 own-array 守門擋下。
    const forged = Object.assign(Object.create({ licenses: [], incidents: [] }), { tenant: "A", complete: true }) as unknown as Parameters<typeof reconcileToStore>[2];
    await expect(reconcileToStore(clock, CFG, forged, storeA)).rejects.toThrow(/own array/);
    expect(storeA.upserts).toHaveLength(0);
    expect(storeA.resolves).toHaveLength(0);
  });

  it("M-6 per-tenant 序列化【模組強制】：並發同租戶 reconcile 不交錯（snapshot maxInFlight=1；刪強制會變紅）", async () => {
    const clock = new FakeClock(T0);
    const store = new FakeStore("A");
    store.snapshotDelayMs = 25; // 製造重疊窗口：若未序列化，兩個 snapshot 會同時在飛。
    const input = authoritativeTenantInput("A", [], [
      { id: "I1", tenant: "A", subjectRef: "Patient/9", category: "x", occurredAt: T0, legalDeadlineAt: T0 - MS.hour },
    ]);
    await Promise.all([
      reconcileToStore(clock, CFG, input, store),
      reconcileToStore(clock, CFG, input, store),
    ]);
    expect(store.maxInFlight, "同租戶 reconcile 必序列化，snapshot 不得並發").toBe(1);
  });

  it("per-tenant 序列化不擋【不同租戶】並發（各自獨立 store）", async () => {
    const clock = new FakeClock(T0);
    const sa = new FakeStore("A");
    const sb = new FakeStore("B");
    sa.snapshotDelayMs = 20;
    sb.snapshotDelayMs = 20;
    const t0 = Date.now();
    await Promise.all([
      reconcileToStore(clock, CFG, authoritativeTenantInput("A", [], []), sa),
      reconcileToStore(clock, CFG, authoritativeTenantInput("B", [], []), sb),
    ]);
    // 不同租戶可並行：總耗時應接近單一 delay（~20ms）而非兩倍序列（~40ms）。寬鬆上界避免 CI 抖動。
    expect(Date.now() - t0).toBeLessThan(200);
  });

  it("輸入外殼硬化②：authoritativeTenantInput 回傳【凍結】外殼，欄位不可事後重新賦值", () => {
    const a = authoritativeTenantInput("A", [], []);
    expect(Object.isFrozen(a)).toBe(true);
    // ESM strict mode 下對凍結物件賦值會丟 TypeError。
    expect(() => {
      (a as unknown as { incidents: unknown[] }).incidents = [{ evil: true }];
    }).toThrow();
  });
});
