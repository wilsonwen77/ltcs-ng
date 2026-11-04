import { describe, it, expect } from "vitest";
import { UnrecoverableError } from "bullmq";
import { IdempotencyConflictError } from "../src/domain/outbox/types";
import { DownstreamBusyError } from "../src/runtime/bullmq/dedupeStore";
import {
  NonRetryableOutboxError,
  isNonRetryable,
  toBullMqThrow,
} from "../src/runtime/bullmq/retryClassification";

/**
 * Live BullMQ outbox 的非重試快速 DLQ 分類（R2 parity：對齊參考狀態機 retryable===false→dead）。
 * 純函式測試，不需 Redis。
 */
describe("outbox live 路徑 — 非重試錯誤快速 DLQ 分類", () => {
  it("IdempotencyConflictError(同鍵不同內容) → 非重試 → UnrecoverableError", () => {
    const e = new IdempotencyConflictError("K1", "payload hash mismatch");
    expect(isNonRetryable(e)).toBe(true);
    const mapped = toBullMqThrow(e);
    expect(mapped).toBeInstanceOf(UnrecoverableError);
    expect(mapped.message).toContain("K1");
  });

  it("NonRetryableOutboxError(業務永久拒絕) → 非重試 → UnrecoverableError", () => {
    const e = new NonRetryableOutboxError("downstream 400 validation reject");
    expect(isNonRetryable(e)).toBe(true);
    expect(toBullMqThrow(e)).toBeInstanceOf(UnrecoverableError);
  });

  it("一般暫時性錯誤 → 可重試 → 原錯誤(非 UnrecoverableError，走 attempts/backoff)", () => {
    const e = new Error("ECONNRESET downstream 5xx");
    expect(isNonRetryable(e)).toBe(false);
    const mapped = toBullMqThrow(e);
    expect(mapped).toBe(e); // 原樣丟出，保留重試
    expect(mapped).not.toBeInstanceOf(UnrecoverableError);
  });

  it("DownstreamBusyError 分類為可重試(即使 worker 另以 moveToDelayed 處理，亦不得被誤判永久)", () => {
    const e = new DownstreamBusyError("K2");
    expect(isNonRetryable(e)).toBe(false);
    expect(toBullMqThrow(e)).not.toBeInstanceOf(UnrecoverableError);
  });

  it("非 Error 丟出物 → 包成 Error、視為可重試", () => {
    const mapped = toBullMqThrow("boom");
    expect(mapped).toBeInstanceOf(Error);
    expect(mapped).not.toBeInstanceOf(UnrecoverableError);
    expect(mapped.message).toContain("boom");
  });
});
