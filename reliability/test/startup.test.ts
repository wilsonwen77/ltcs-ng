import { describe, it, expect, vi, afterEach } from "vitest";
import { ensureRedisReadyOrExit } from "../src/runtime/startup";
import type { RedisInspection } from "../src/runtime/bullmq/connection";

/**
 * 守門「接線」回歸測試（Codex Gate）：decideStartup 是純判定、已另測；這裡驗 runtime 實際接線
 * ——reject→process.exitCode=1 的 fail-closed 行為必須被鎖住（刪掉接線要會紅）。用注入的 inspect
 * 與假 logger，涵蓋三分支，不需真 Redis、不執行整個 main()。
 */
const URL = "redis://127.0.0.1:16379";
const fakeLogger = () => ({ error: vi.fn(), warn: vi.fn() });
const inspectOf = (i: RedisInspection) => () => Promise.resolve(i);

describe("startup — ensureRedisReadyOrExit 守門接線（fail-closed）", () => {
  const savedExit = process.exitCode;
  afterEach(() => {
    process.exitCode = savedExit; // 還原，避免污染 vitest 退出碼
    vi.restoreAllMocks();
  });

  it("不可達 → 回 false、設 process.exitCode=1、記 error、不放行", async () => {
    const log = fakeLogger();
    const ok = await ensureRedisReadyOrExit(log, inspectOf({ reachable: false, bullmqCompatible: false, aofEnabled: false, error: "ECONNREFUSED" }), () => URL);
    expect(ok).toBe(false);
    expect(process.exitCode).toBe(1);
    expect(log.error).toHaveBeenCalledOnce();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("版本 < 5（原生 6379）→ 回 false、exitCode=1、error 訊息提示 16379", async () => {
    const log = fakeLogger();
    const ok = await ensureRedisReadyOrExit(
      log,
      inspectOf({ reachable: true, version: "3.0.504", major: 3, bullmqCompatible: false, aofEnabled: false, tcpPort: "6379" }),
      () => "redis://127.0.0.1:6379",
    );
    expect(ok).toBe(false);
    expect(process.exitCode).toBe(1);
    expect(String(log.error.mock.calls[0]?.[0])).toContain("16379");
  });

  it("可用但 AOF 未開 → 回 true、不改 exitCode、記 warn（放行但告警）", async () => {
    process.exitCode = 0;
    const log = fakeLogger();
    const ok = await ensureRedisReadyOrExit(log, inspectOf({ reachable: true, version: "7.4", major: 7, bullmqCompatible: true, aofEnabled: false }), () => URL);
    expect(ok).toBe(true);
    expect(process.exitCode).toBe(0);
    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("可用且 AOF 已開 → 回 true、無 error/warn", async () => {
    process.exitCode = 0;
    const log = fakeLogger();
    const ok = await ensureRedisReadyOrExit(log, inspectOf({ reachable: true, version: "7.4", major: 7, bullmqCompatible: true, aofEnabled: true }), () => URL);
    expect(ok).toBe(true);
    expect(process.exitCode).toBe(0);
    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });
});
