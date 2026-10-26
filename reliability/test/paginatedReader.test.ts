import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { PaginatedTenantReader } from "../src/runtime/fhir/paginatedReader";
import { reconcileAllTenants } from "../src/runtime/liveReconcile";
import type { AsyncFlagStore } from "../src/runtime/fhir/fhirFlagSink";
import type { Flag } from "../src/domain/scheduler/flags";
import { FakeClock, MS } from "../src/domain/clock";

const T0 = 1_760_000_000_000;
const CFG = { license: { windowDays: 30 }, incident: { warnWithinMs: 24 * MS.hour } };

/**
 * 正式 FHIR 分頁讀取器：假 HTTP server 分頁實證（免 Redis）。
 * 證「讀完整頁才回」＋ fail-closed（任一頁失敗/格式不符 → 拋、不回部分 → close-stale 不執行、不誤關）。
 */
describe("PaginatedTenantReader：分頁讀盡 + fail-closed", () => {
  let server: Server;
  let base: string;
  // 可由個別測試覆寫的路由行為（回傳 [status, bodyObj, extraHeaders?]；302 用 extraHeaders.location）。
  let handler: (url: string) => [number, unknown, Record<string, string>?];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const [status, body, extra] = handler(req.url ?? "");
      res.writeHead(status, { "content-type": "application/json", ...(extra ?? {}) });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("跟 next 讀盡多頁 → 組裝完整 licenses/incidents", async () => {
    handler = (url) => {
      if (url === "/tenants") return [200, { items: ["T"], next: null }];
      if (url === "/tenants/T/licenses") return [200, { items: [{ id: "L1", tenant: "T" }], next: `${base}/tenants/T/licenses?p=1` }];
      if (url === "/tenants/T/licenses?p=1") return [200, { items: [{ id: "L2", tenant: "T" }, { id: "L3", tenant: "T" }], next: null }];
      if (url === "/tenants/T/incidents") return [200, { items: [{ id: "I1", tenant: "T" }], next: null }];
      return [404, { items: [] }];
    };
    const reader = new PaginatedTenantReader(base);
    expect(await reader.tenants()).toEqual(["T"]);
    const recs = await reader.recordsFor("T");
    expect(recs.licenses.map((l) => l.id)).toEqual(["L1", "L2", "L3"]); // 三頁讀盡
    expect(recs.incidents.map((i) => i.id)).toEqual(["I1"]);
  });

  it("fail-closed：任一頁 HTTP 500 → recordsFor 拋、絕不回部分", async () => {
    handler = (url) => {
      if (url === "/tenants/T/licenses") return [200, { items: [{ id: "L1", tenant: "T" }], next: `${base}/tenants/T/licenses?p=1` }];
      if (url === "/tenants/T/licenses?p=1") return [500, { error: "boom" }]; // 第二頁炸
      return [200, { items: [], next: null }];
    };
    const reader = new PaginatedTenantReader(base);
    await expect(reader.recordsFor("T")).rejects.toThrow(/HTTP 500/);
  });

  it("fail-closed：頁格式不符（items 非陣列）→ 拋", async () => {
    handler = () => [200, { items: { not: "array" }, next: null }];
    const reader = new PaginatedTenantReader(base);
    await expect(reader.recordsFor("T")).rejects.toThrow(/items 陣列/);
  });

  it("fail-closed（Codex B1）：頁【缺 next 欄位】→ 拋（不當成正常結尾，否則截斷回應會被誤判完整→誤關）", async () => {
    handler = (url) => {
      if (url === "/tenants/T/licenses") return [200, { items: [{ id: "L1", tenant: "T" }] }]; // 故意沒有 next 欄位
      return [200, { items: [], next: null }];
    };
    const reader = new PaginatedTenantReader(base);
    await expect(reader.recordsFor("T")).rejects.toThrow(/缺 next/);
  });

  it("fail-closed（Codex B1）：next 跨來源絕對 URL → 拋（防游標指向他站）", async () => {
    handler = (url) => {
      if (url === "/tenants/T/licenses") return [200, { items: [{ id: "L1", tenant: "T" }], next: "http://evil.example.com/x" }];
      return [200, { items: [], next: null }];
    };
    const reader = new PaginatedTenantReader(base);
    await expect(reader.recordsFor("T")).rejects.toThrow(/跨來源/);
  });

  it("deny-proof（Codex B2 整合）：壞 schema（legalDeadlineAt 非數字/缺欄位）通過 reader 後，reconcileToStore 權威邊界拒收 → close-stale 不執行、既有告警不被誤關", async () => {
    handler = (url) => {
      if (url === "/tenants") return [200, { items: ["T"], next: null }];
      if (url === "/tenants/T/licenses") return [200, { items: [], next: null }];
      // incident 有 tenant/id（過 reader 最小驗證），但 legalDeadlineAt 是字串＝壞資料。
      if (url === "/tenants/T/incidents") return [200, { items: [{ id: "I1", tenant: "T", subjectRef: "Patient/1", category: "x", occurredAt: T0, legalDeadlineAt: "not-a-number" }], next: null }];
      return [404, { items: [] }];
    };
    const reader = new PaginatedTenantReader(base);
    const store = makeFakeStore("T");
    await store.upsert({ dedupeKey: "incident-deadline:T:OLD:v1:overdue", subject: "P/9", code: "incident-report-overdue", severity: "critical", message: "keep", createdAt: T0 });
    const upsertsBefore = store.upsertCalls; // 預置用掉的 upsert 次數

    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, () => store).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect((err.tenantErrors as Map<string, Error>).get("T")!.message).toMatch(/finite number/);
    // 🔴 任何 store 動作前攔截：reconcile 期間 snapshot/upsert/resolve 皆未被呼叫（Codex r2：不只看 resolveCalls）。
    expect(store.snapshotCalls).toBe(0);
    expect(store.upsertCalls).toBe(upsertsBefore); // reconcile 期間零新增 upsert
    expect(store.resolveCalls).toBe(0);
  });

  it("deny-proof（Codex r2 B2）：optional 欄位 reportedAt 壞值（null）→ 權威邊界拒收、store 零動作（否則會誤判準時通報而 resolve）", async () => {
    handler = (url) => {
      if (url === "/tenants") return [200, { items: ["T"], next: null }];
      if (url === "/tenants/T/licenses") return [200, { items: [], next: null }];
      // 必要欄位齊，但 optional 的 reportedAt=null（壞值）；若不擋，scan 會把它當「已通報」而 resolve 既有 overdue。
      if (url === "/tenants/T/incidents") return [200, { items: [{ id: "I1", tenant: "T", subjectRef: "P/1", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1, reportedAt: null }], next: null }];
      return [404, { items: [] }];
    };
    const reader = new PaginatedTenantReader(base);
    const store = makeFakeStore("T");
    await store.upsert({ dedupeKey: "incident-deadline:T:OLD:v1:overdue", subject: "P/9", code: "incident-report-overdue", severity: "critical", message: "keep", createdAt: T0 });
    const before = store.upsertCalls; // 預置用掉 1 次

    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, () => store).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect((err.tenantErrors as Map<string, Error>).get("T")!.message).toMatch(/reportedAt.*finite number/);
    expect(store.snapshotCalls).toBe(0);
    expect(store.upsertCalls).toBe(before); // reconcile 期間零 upsert
    expect(store.resolveCalls).toBe(0); // 沒誤 resolve
  });

  it("deny-proof（Codex r3 B2）：optional 欄位 obligationVersion 壞值（非字串）→ 權威邊界拒收、store 零動作", async () => {
    handler = (url) => {
      if (url === "/tenants") return [200, { items: ["T"], next: null }];
      if (url === "/tenants/T/licenses") return [200, { items: [], next: null }];
      // obligationVersion 併入 dedupeKey；壞值（數字）若不擋會造成錯誤去重鍵。
      if (url === "/tenants/T/incidents") return [200, { items: [{ id: "I1", tenant: "T", subjectRef: "P/1", category: "x", occurredAt: T0, legalDeadlineAt: T0 - 1, obligationVersion: 5 }], next: null }];
      return [404, { items: [] }];
    };
    const reader = new PaginatedTenantReader(base);
    const store = makeFakeStore("T");
    await store.upsert({ dedupeKey: "incident-deadline:T:OLD:v1:overdue", subject: "P/9", code: "incident-report-overdue", severity: "critical", message: "keep", createdAt: T0 });
    const upsertsBefore = store.upsertCalls;

    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, () => store).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect((err.tenantErrors as Map<string, Error>).get("T")!.message).toMatch(/obligationVersion/);
    expect(store.snapshotCalls).toBe(0);
    expect(store.upsertCalls).toBe(upsertsBefore);
    expect(store.resolveCalls).toBe(0);
  });

  it("fail-closed（Codex r2 B1）：baseUrl 帶 query/fragment → constructor 拒絕", () => {
    expect(() => new PaginatedTenantReader(`${base}/api?x=1`)).toThrow(/query\/fragment/);
    expect(() => new PaginatedTenantReader(`${base}/api#frag`)).toThrow(/query\/fragment/);
  });

  it("fail-closed（Codex r2 B1）：頁回 302 重導向 → redirect:'error' 使之變錯、不自動跟隨（防跨站/部分資料）", async () => {
    handler = (url) => {
      if (url === "/tenants/T/licenses") return [302, {}, { location: `${base}/tenants/T/licenses?p=1` }]; // 任何重導向都該變錯
      return [200, { items: [], next: null }];
    };
    const reader = new PaginatedTenantReader(base);
    await expect(reader.recordsFor("T")).rejects.toThrow();
  });

  it("deny-proof（整合）：reader 某頁失敗 → 該租戶進 errors、close-stale【不執行】→ 既有告警不被誤關", async () => {
    handler = (url) => {
      if (url === "/tenants") return [200, { items: ["T"], next: null }];
      if (url === "/tenants/T/licenses") return [500, { error: "boom" }]; // licenses 第一頁就炸
      return [200, { items: [], next: null }];
    };
    const reader = new PaginatedTenantReader(base);

    // fake 持久 store：預置一筆既有告警；若 close-stale 誤跑，會被 resolve 掉。
    const store = makeFakeStore("T");
    await store.upsert({ dedupeKey: "license-expiry:T:OLD:expiring", subject: "P/1", code: "license-expiry", severity: "warning", message: "keep", createdAt: T0 });

    // reader 失敗 → reconcileAllTenants 把 T 收進 errors（AggregateError），makeStore 之後的 reconcileToStore 根本沒跑。
    const err: any = await reconcileAllTenants(new FakeClock(T0), CFG, reader, () => store).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(AggregateError);
    expect((err.tenantErrors as Map<string, Error>).get("T")!.message).toMatch(/HTTP 500/);
    // 🔴 關鍵：既有告警原封不動（close-stale 沒跑、resolve 沒被呼叫）。
    expect((await store.snapshot()).map((f) => f.dedupeKey)).toEqual(["license-expiry:T:OLD:expiring"]);
    expect(store.resolveCalls).toBe(0);
  });
});

// 最小 fake AsyncFlagStore（記憶體 Map），附 resolveCalls 計數以證 close-stale 未被呼叫。
function makeFakeStore(tenant: string): AsyncFlagStore & { resolveCalls: number; upsertCalls: number; snapshotCalls: number } {
  const m = new Map<string, Flag>();
  return {
    tenant,
    resolveCalls: 0,
    upsertCalls: 0,
    snapshotCalls: 0,
    async upsert(f: Flag) {
      (this as { upsertCalls: number }).upsertCalls += 1;
      const created = !m.has(f.dedupeKey);
      m.set(f.dedupeKey, f);
      return { created };
    },
    async resolve(dedupeKey: string) {
      (this as { resolveCalls: number }).resolveCalls += 1;
      return m.delete(dedupeKey);
    },
    async snapshot() {
      (this as { snapshotCalls: number }).snapshotCalls += 1;
      return [...m.values()];
    },
  };
}
