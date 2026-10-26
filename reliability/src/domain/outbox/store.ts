import type { OutboxMessage, OutboxStore } from "./types";

/**
 * In-memory OutboxStore for deterministic unit tests of the OutboxProcessor
 * state machine. In production the append-only 申報台帳 (FHIR, with idempotency
 * key, 規範文件 §2) backs this role.
 *
 * NOTE (Codex R2): the BullMQ runtime does NOT drive OutboxProcessor over this
 * store. The BullMQ job (Redis) is the durable store there; see processor.ts.
 */
export class InMemoryOutboxStore<P = unknown> implements OutboxStore<P> {
  private byId = new Map<string, OutboxMessage<P>>();
  private byKey = new Map<string, string>();

  put(msg: OutboxMessage<P>): void {
    this.byId.set(msg.id, msg);
    this.byKey.set(msg.idempotencyKey, msg.id);
  }

  get(id: string): OutboxMessage<P> | undefined {
    return this.byId.get(id);
  }

  getByIdempotencyKey(key: string): OutboxMessage<P> | undefined {
    const id = this.byKey.get(key);
    return id ? this.byId.get(id) : undefined;
  }

  all(): OutboxMessage<P>[] {
    return [...this.byId.values()];
  }

  dueForSend(now: number): OutboxMessage<P>[] {
    return this.all().filter(
      (m) => (m.state === "pending" || m.state === "failed") && m.nextAttemptAt <= now,
    );
  }

  stuckSending(now: number, timeoutMs: number): OutboxMessage<P>[] {
    return this.all().filter(
      (m) => m.state === "sending" && m.sendingSince !== undefined && now - m.sendingSince >= timeoutMs,
    );
  }

  dead(): OutboxMessage<P>[] {
    return this.all().filter((m) => m.state === "dead");
  }
}
