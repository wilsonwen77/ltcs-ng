import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * 入口接線回歸（Codex Gate Major2 收尾）：鎖住 runtime/index.ts 的 main() 真的「守門 reject →
 * 立即 return、不建任何連線/queue」，以及「單純 import 不會觸發守門（isDirectRun guard）」。
 * 這能讓「main 忽略 false 繼續建 queue」的存活變異變紅——即 Codex 指出的未鎖接線。
 */
const ensureMock = vi.fn<() => Promise<boolean>>();
vi.mock("../src/runtime/startup", () => ({ ensureRedisReadyOrExit: () => ensureMock() }));

// createConnection 是守門放行後「第一個副作用」；reject 時絕不該被呼叫。
const createConnectionMock = vi.fn(() => {
  throw new Error("createConnection 不應在守門 reject 後被呼叫");
});
vi.mock("../src/runtime/bullmq/connection", () => ({ createConnection: createConnectionMock }));

const { main } = await import("../src/runtime/index");
// 在任何 beforeEach reset 之前，鎖定「import 當下守門被呼叫幾次」。若 isDirectRun 被改成 true
// (或 guard 被拿掉)，main 會在 import 時自動跑並呼叫守門 → 此值變 1 → 測試紅（Codex r4 修：
// 不可依賴 reset 後的 live 狀態，否則變異假綠）。
const guardCallsAtImport = ensureMock.mock.calls.length;

describe("runtime main — 守門 reject 時不建任何連線/queue（fail-closed 接線）", () => {
  beforeEach(() => {
    ensureMock.mockReset();
    createConnectionMock.mockClear();
  });

  it("單純 import 不會觸發守門（isDirectRun guard：被測試載入時不自動跑 main）", () => {
    expect(guardCallsAtImport, "import 階段不應自動跑 main/呼叫守門").toBe(0);
  });

  it("守門回 false → main() 立即 return、createConnection 不被呼叫", async () => {
    ensureMock.mockResolvedValue(false);
    await expect(main()).resolves.toBeUndefined();
    expect(ensureMock).toHaveBeenCalledOnce();
    expect(createConnectionMock, "reject 後不得建立連線/queue").not.toHaveBeenCalled();
  });
});
