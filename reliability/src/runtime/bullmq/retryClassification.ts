import { UnrecoverableError } from "bullmq";
import { IdempotencyConflictError } from "../../domain/outbox/types";

/**
 * Live BullMQ outbox 路徑的「可重試 vs 永久(非重試)」錯誤分類 — 對齊參考狀態機
 * (domain/outbox/processor.ts) 的語意：`SendResult.retryable === false` → 直接 dead(DLQ)。
 *
 * 參考版以 SendResult 欄位表達；live 版的 effect 只會「丟例外」，故改以例外型別表達：
 *   - 預設：丟出的例外「可重試」(暫時性，如下游 5xx/連線中斷)，走 BullMQ attempts/backoff。
 *   - 永久性(非重試)：重試也不會成功的業務性拒絕 —— 同鍵不同內容衝突
 *     (IdempotencyConflictError)、或 effect 明確標記的 NonRetryableOutboxError
 *     (如格式/驗證/契約違規、下游 4xx 永久拒絕) —— 不應消耗 5 次重試額度，直接進 DLQ。
 */

/**
 * 永久性(非重試)送件錯誤基類：由 effect 在「重試也不會成功」時丟出，
 * 讓 live worker 直接把 job 推進 DLQ，不浪費 attempts/backoff。
 */
export class NonRetryableOutboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableOutboxError";
  }
}

/** 永久性錯誤判定：NonRetryableOutboxError 或 IdempotencyConflictError(同鍵不同內容，重送必再衝突)。 */
export function isNonRetryable(e: unknown): boolean {
  return e instanceof NonRetryableOutboxError || e instanceof IdempotencyConflictError;
}

/**
 * 把 effect 丟出的錯誤映射為 live worker 應丟出的型別：
 *   - 永久性 → BullMQ `UnrecoverableError`：BullMQ 立即把 job 移到 failed(DLQ)，不消耗剩餘重試。
 *   - 其餘    → 原錯誤(非 Error 先包成 Error)：走 BullMQ attempts/backoff 正常重試。
 * 純函式、無副作用、不觸 Redis，可單元測試。
 */
export function toBullMqThrow(e: unknown): Error {
  const err = e instanceof Error ? e : new Error(String(e));
  return isNonRetryable(err) ? new UnrecoverableError(err.message) : err;
}
