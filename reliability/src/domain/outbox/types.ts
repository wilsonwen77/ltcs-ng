/**
 * Outbox pattern for 申報送件 (claim submission) and any other at-least-once
 * external send whose effect must be deduped downstream (see lines 36–47 for the
 * exact semantics — delivery is at-least-once; at-most-once effect requires the
 * downstream to dedupe on idempotencyKey). States:
 *
 *   pending ──dispatch──> sending ──ack ok / duplicate──> confirmed
 *                            │
 *                            ├── retryable error / timeout ──> failed ──(due)──> sending …
 *                            └── non-retryable OR attempts exhausted ──> dead (DLQ)
 *
 * Idempotency: every message carries an `idempotencyKey`. The downstream
 * receiver dedupes on it, so a timeout resend is effected AT MOST ONCE.
 */
export type OutboxState = "pending" | "sending" | "confirmed" | "failed" | "dead";

export interface OutboxMessage<P = unknown> {
  id: string;
  /** Business idempotency key; downstream dedupes on this. */
  idempotencyKey: string;
  kind: string;
  payload: P;
  state: OutboxState;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  updatedAt: number;
  /** Earliest time this message may be (re)dispatched. */
  nextAttemptAt: number;
  /** Set while state === "sending"; used to detect crashed/stuck sends. */
  sendingSince?: number;
  lastError?: string;
  confirmedAt?: number;
  /** payload 內容雜湊：同 key 但不同 payload = 衝突(Codex R3)，不得靜默回舊訊息。 */
  payloadHash?: string;
}

/**
 * 語意宣告(Codex R3)：本 outbox 保證「AT-LEAST-ONCE 送達」(逾時/當機會重送)。
 * 「EXACTLY-ONCE 生效」仰賴「下游以 idempotencyKey 原子去重」。
 * idempotencyKey 必須由呼叫端組出且足以唯一界定一筆業務送件：
 *   tenant + kind + destination + businessId + version。
 */
export class IdempotencyConflictError extends Error {
  constructor(key: string, detail: string) {
    super(`idempotency conflict for key=${key}: ${detail}`);
    this.name = "IdempotencyConflictError";
  }
}

export interface SendResult {
  ok: boolean;
  /** When ok=false: whether a retry could succeed. Defaults to retryable. */
  retryable?: boolean;
  /** When ok=true: receiver reported it already had this idempotencyKey. */
  duplicate?: boolean;
  error?: string;
}

export interface Sender<P = unknown> {
  send(msg: OutboxMessage<P>): Promise<SendResult>;
}

export interface OutboxStore<P = unknown> {
  put(msg: OutboxMessage<P>): void;
  get(id: string): OutboxMessage<P> | undefined;
  getByIdempotencyKey(key: string): OutboxMessage<P> | undefined;
  all(): OutboxMessage<P>[];
  /** pending / failed messages whose nextAttemptAt <= now. */
  dueForSend(now: number): OutboxMessage<P>[];
  /** messages stuck in "sending" longer than timeoutMs (crashed worker / lost ack). */
  stuckSending(now: number, timeoutMs: number): OutboxMessage<P>[];
  dead(): OutboxMessage<P>[];
}
