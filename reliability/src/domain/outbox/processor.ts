import { createHash } from "node:crypto";
import type { Clock } from "../clock";
import { IdempotencyConflictError } from "./types";
import type { OutboxMessage, OutboxStore, Sender } from "./types";

/** 結構化冪等鍵：確保含 tenant/kind/destination/businessId/version(Codex R3)。 */
export function buildIdempotencyKey(p: {
  tenant: string;
  kind: string;
  destination: string;
  businessId: string;
  version: string | number;
}): string {
  return [p.tenant, p.kind, p.destination, p.businessId, String(p.version)]
    .map((s) => String(s).replace(/[|]/g, "_"))
    .join("|");
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload) ?? "null").digest("hex");
}

export interface OutboxConfig {
  maxAttempts: number;
  baseBackoffMs: number;
  /** A "sending" message older than this is treated as timed-out and re-queued. */
  sendTimeoutMs: number;
}

export interface DispatchReport {
  attempted: number;
  confirmed: number;
  retried: number;
  dead: number;
  reapedTimeouts: number;
}

let counter = 0;
function newId(): string {
  counter += 1;
  return `ob_${Date.now().toString(36)}_${counter}`;
}

/**
 * Core outbox state machine (transport-agnostic). Used by unit tests (FakeClock
 * + fake Sender) and available for environments WITHOUT BullMQ.
 *
 * NOTE (Codex R2): the BullMQ runtime (runtime/index.ts) does NOT drive this
 * processor. There, the durable store is the BullMQ job itself (Redis), retry/
 * backoff/DLQ are BullMQ-native (attempts + failed set), and downstream replay
 * is best-effort suppressed by RedisDedupeStore (true exactly-once still needs
 * the downstream to dedupe atomically on idempotencyKey). This processor remains
 * the reference state machine and the non-BullMQ fallback; it is not on the
 * BullMQ runtime send path. (Full parity — non-retryable fast-DLQ, sendTimeout,
 * idempotency-conflict, confirmed/dead ledger — in the BullMQ path is R2.)
 */
export class OutboxProcessor<P = unknown> {
  constructor(
    private readonly store: OutboxStore<P>,
    private readonly sender: Sender<P>,
    private readonly clock: Clock,
    private readonly cfg: OutboxConfig,
  ) {}

  private backoff(attempts: number): number {
    return this.cfg.baseBackoffMs * 2 ** Math.max(0, attempts - 1);
  }

  /**
   * Idempotent enqueue: a duplicate idempotencyKey returns the existing message
   * instead of creating a second send. This blocks double-submission at the
   * source (e.g. a double-clicked 申報送件).
   */
  enqueue(kind: string, idempotencyKey: string, payload: P): OutboxMessage<P> {
    const hash = hashPayload(payload);
    const existing = this.store.getByIdempotencyKey(idempotencyKey);
    if (existing) {
      // 真冪等重放：kind 與 payload 皆相同才回舊訊息。
      // 同 key 但 kind/payload 不同 = 衝突 → 報錯，不得靜默回舊(Codex R3)。
      if (existing.kind !== kind || (existing.payloadHash ?? hashPayload(existing.payload)) !== hash) {
        throw new IdempotencyConflictError(
          idempotencyKey,
          `existing kind=${existing.kind}/hash differs from incoming kind=${kind}`,
        );
      }
      return existing;
    }
    const now = this.clock.now();
    const msg: OutboxMessage<P> = {
      id: newId(),
      idempotencyKey,
      kind,
      payload,
      payloadHash: hash,
      state: "pending",
      attempts: 0,
      maxAttempts: this.cfg.maxAttempts,
      createdAt: now,
      updatedAt: now,
      nextAttemptAt: now,
    };
    this.store.put(msg);
    return msg;
  }

  /**
   * Re-queue sends stuck in "sending" past the timeout (crashed worker or lost
   * ack). They are retried WITH THE SAME idempotencyKey so the receiver dedupes.
   */
  reapTimeouts(): number {
    const now = this.clock.now();
    let reaped = 0;
    for (const msg of this.store.stuckSending(now, this.cfg.sendTimeoutMs)) {
      msg.lastError = "send-timeout";
      msg.sendingSince = undefined;
      if (msg.attempts >= msg.maxAttempts) {
        msg.state = "dead";
      } else {
        msg.state = "failed";
        msg.nextAttemptAt = now + this.backoff(msg.attempts);
      }
      msg.updatedAt = now;
      this.store.put(msg);
      reaped += 1;
    }
    return reaped;
  }

  /** Dispatch every due message once. Returns a per-pass report. */
  async dispatchDue(): Promise<DispatchReport> {
    const report: DispatchReport = { attempted: 0, confirmed: 0, retried: 0, dead: 0, reapedTimeouts: 0 };
    report.reapedTimeouts = this.reapTimeouts();

    const now = this.clock.now();
    for (const msg of this.store.dueForSend(now)) {
      report.attempted += 1;
      msg.state = "sending";
      msg.sendingSince = this.clock.now();
      msg.attempts += 1;
      msg.updatedAt = msg.sendingSince;
      this.store.put(msg);

      let res;
      try {
        res = await this.sender.send(msg);
      } catch (err) {
        res = { ok: false, retryable: true, error: err instanceof Error ? err.message : String(err) };
      }

      const t = this.clock.now();
      msg.sendingSince = undefined;
      msg.updatedAt = t;

      if (res.ok || res.duplicate) {
        msg.state = "confirmed";
        msg.confirmedAt = t;
        report.confirmed += 1;
      } else {
        msg.lastError = res.error;
        const retryable = res.retryable !== false;
        if (!retryable || msg.attempts >= msg.maxAttempts) {
          msg.state = "dead";
          report.dead += 1;
        } else {
          msg.state = "failed";
          msg.nextAttemptAt = t + this.backoff(msg.attempts);
          report.retried += 1;
        }
      }
      this.store.put(msg);
    }
    return report;
  }
}
