import { describe, it, expect } from "vitest";
import { FhirFlagSink } from "../src/runtime/fhir/fhirFlagSink";
import type { Flag } from "../src/domain/scheduler/flags";

const FLAG: Flag = {
  dedupeKey: "incident-deadline:A:I1:v1:overdue",
  subject: "Patient/9",
  code: "incident-report-overdue",
  severity: "critical",
  message: "逾期",
  createdAt: 1_760_000_000_000,
  data: { tenant: "A" },
};

/** 記錄每次 fetch 的 url/method/headers/body，並回傳預設好的 Response。 */
function fakeFetch(responder: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return responder(url, init);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const sink = (fn: typeof fetch) => new FhirFlagSink({ baseUrl: "http://bff.test/", tenant: "A", token: "TKN-A", fetchImpl: fn });

describe("FhirFlagSink — 對齊 Lane-B /flags 契約", () => {
  it("upsert → PUT /flags，帶 Bearer、body=flag，回 {created,id}", async () => {
    const { fn, calls } = fakeFetch(() => new Response(JSON.stringify({ dedupeKey: FLAG.dedupeKey, created: true, id: "flag-1" }), { status: 201 }));
    const r = await sink(fn).upsert(FLAG);
    expect(r).toEqual({ created: true, id: "flag-1" });
    expect(calls[0]!.url).toBe("http://bff.test/flags");
    expect(calls[0]!.init.method).toBe("PUT");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer TKN-A");
    expect(JSON.parse(calls[0]!.init.body as string).dedupeKey).toBe(FLAG.dedupeKey);
  });

  it("upsert 既有 → created:false", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ dedupeKey: FLAG.dedupeKey, created: false, id: "flag-1" }), { status: 200 }));
    expect(await sink(fn).upsert(FLAG)).toEqual({ created: false, id: "flag-1" });
  });

  it("resolve → POST /flags/resolve {dedupeKey}，回 resolved", async () => {
    const { fn, calls } = fakeFetch(() => new Response(JSON.stringify({ dedupeKey: FLAG.dedupeKey, resolved: true }), { status: 200 }));
    expect(await sink(fn).resolve(FLAG.dedupeKey)).toBe(true);
    expect(calls[0]!.url).toBe("http://bff.test/flags/resolve");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ dedupeKey: FLAG.dedupeKey });
  });

  it("snapshot → GET /flags，complete:true 且 tenant 相符 → 回 Flag[]（dedupeKey 保真、缺欄補預設）", async () => {
    const { fn, calls } = fakeFetch(() => new Response(JSON.stringify({ tenant: "A", complete: true, flags: [{ dedupeKey: FLAG.dedupeKey, code: "x" }] }), { status: 200 }));
    const flags = await sink(fn).snapshot();
    expect(calls[0]!.init.method).toBe("GET");
    expect(flags).toHaveLength(1);
    expect(flags[0]!.dedupeKey).toBe(FLAG.dedupeKey);
    expect(flags[0]!.severity).toBe("info"); // 缺欄補預設
  });

  it("snapshot fail-closed：後端 503（不完整快照）→ 丟例外，絕不回空集", async () => {
    const { fn } = fakeFetch(() => new Response("flag snapshot unverifiable/incomplete", { status: 503 }));
    await expect(sink(fn).snapshot()).rejects.toThrow(/503/);
  });

  it("snapshot fail-closed：complete 非 true → 丟例外（不交部分集合）", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ tenant: "A", flags: [] }), { status: 200 }));
    await expect(sink(fn).snapshot()).rejects.toThrow(/not marked complete/);
  });

  it("snapshot fail-closed：回傳 tenant ≠ 本 sink 綁定租戶（錯租戶內容）→ 丟例外", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ tenant: "B", complete: true, flags: [] }), { status: 200 }));
    await expect(sink(fn).snapshot()).rejects.toThrow(/tenant mismatch/);
  });

  it("snapshot fail-closed：entry 缺 dedupeKey（壞資料）→ 丟例外，不靜默過濾", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ tenant: "A", complete: true, flags: [{ code: "x" }] }), { status: 200 }));
    await expect(sink(fn).snapshot()).rejects.toThrow(/missing dedupeKey/);
  });

  it("upsert 非 2xx → 丟例外（不靜默成功）", async () => {
    const { fn } = fakeFetch(() => new Response("forbidden", { status: 403 }));
    await expect(sink(fn).upsert(FLAG)).rejects.toThrow(/403/);
  });

  it("成功回應 fail-closed：2xx 但 body 非 JSON → 丟例外（不吞成 {} 當成功）", async () => {
    const { fn } = fakeFetch(() => new Response("not-json{", { status: 200 }));
    await expect(sink(fn).upsert(FLAG)).rejects.toThrow(/malformed JSON/);
  });

  it("逾時涵蓋 body：2xx headers 已回但 body 永不結束 → 於逾時內丟例外，不 hang（Codex Major）", async () => {
    // 假 fetch 立即回 res，但 res.text() 直到 signal abort 才 reject（模擬 body 不結束）。
    const fn = (async (_url: string, init: RequestInit) => ({
      ok: true,
      status: 200,
      text: () => new Promise<string>((_, rej) => init.signal!.addEventListener("abort", () => rej(new Error("body aborted")))),
    })) as unknown as typeof fetch;
    const s = new FhirFlagSink({ baseUrl: "http://bff.test", tenant: "A", token: "T", timeoutMs: 150, fetchImpl: fn });
    const t0 = Date.now();
    await expect(s.upsert(FLAG)).rejects.toThrow();
    expect(Date.now() - t0, "不得永遠卡在 body").toBeLessThan(3000);
  }, 10_000);

  it("暴露綁定租戶 tenant（供 reconcile 以 store.tenant 當唯一真相）", () => {
    const { fn } = fakeFetch(() => new Response("{}", { status: 200 }));
    expect(sink(fn).tenant).toBe("A");
  });

  it("成功回應 schema fail-closed：PUT 2xx 但缺 boolean created（空 {}）→ 丟錯（不誤報已寫）", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({}), { status: 200 }));
    await expect(sink(fn).upsert(FLAG)).rejects.toThrow(/missing boolean 'created'/);
  });

  it("成功回應 schema fail-closed：PUT 回 dedupeKey 不符 → 丟錯", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ dedupeKey: "WRONG", created: true }), { status: 200 }));
    await expect(sink(fn).upsert(FLAG)).rejects.toThrow(/dedupeKey mismatch/);
  });

  it("成功回應 schema fail-closed：resolve 2xx 但缺 boolean resolved → 丟錯", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({}), { status: 200 }));
    await expect(sink(fn).resolve(FLAG.dedupeKey)).rejects.toThrow(/missing boolean 'resolved'/);
  });

  it("成功回應 schema fail-closed：resolve 回 dedupeKey 不符 → 丟錯（Codex r4）", async () => {
    const { fn } = fakeFetch(() => new Response(JSON.stringify({ dedupeKey: "WRONG", resolved: true }), { status: 200 }));
    await expect(sink(fn).resolve(FLAG.dedupeKey)).rejects.toThrow(/dedupeKey mismatch/);
  });
});
