import { describe, it, expect } from "vitest";
import { FakeClock } from "../src/domain/clock";
import { InMemoryOutboxStore } from "../src/domain/outbox/store";
import { OutboxProcessor, buildIdempotencyKey } from "../src/domain/outbox/processor";
import type { OutboxMessage, Sender, SendResult } from "../src/domain/outbox/types";

const T0 = 1_760_000_000_000;

/** Downstream 申報受理端 that dedupes on idempotencyKey (the append-only 申報台帳). */
class FakeClaimReceiver {
  private seen = new Set<string>();
  /** Side-effect ledger: one entry == one real filing effected. */
  public filings: { key: string; payload: unknown }[] = [];

  submit(key: string, payload: unknown): { firstTime: boolean } {
    if (this.seen.has(key)) return { firstTime: false };
    this.seen.add(key);
    this.filings.push({ key, payload });
    return { firstTime: true };
  }
}

/** Sender whose FIRST physical send loses its ack even though the receiver processed it. */
class AckLosingSender implements Sender {
  private lostOnce = false;
  constructor(private receiver: FakeClaimReceiver) {}
  async send(msg: OutboxMessage): Promise<SendResult> {
    const res = this.receiver.submit(msg.idempotencyKey, msg.payload);
    if (!this.lostOnce && res.firstTime) {
      this.lostOnce = true; // receiver DID record it, but we drop the confirmation
      return { ok: false, retryable: true, error: "ack-timeout" };
    }
    return { ok: true, duplicate: !res.firstTime };
  }
}

describe("outbox — 申報逾時只送一次 (idempotent resend)", () => {
  it("逾時重送：ack 遺失後重送，下游冪等去重，實際只送一次", async () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const receiver = new FakeClaimReceiver();
    const sender = new AckLosingSender(receiver);
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 5,
      baseBackoffMs: 1000,
      sendTimeoutMs: 30_000,
    });

    const msg = outbox.enqueue("claim-submission", "CLAIM-2026-10-A", { amount: 5000 });

    // Attempt 1: receiver records the filing, but ack is lost -> state failed.
    await outbox.dispatchDue();
    expect(receiver.filings).toHaveLength(1);
    expect(store.get(msg.id)!.state).toBe("failed");

    // Wait out the backoff, then attempt 2: receiver dedupes -> confirmed.
    clock.advance(2000);
    await outbox.dispatchDue();

    const final = store.get(msg.id)!;
    expect(final.state).toBe("confirmed");
    expect(final.attempts).toBe(2);
    expect(receiver.filings).toHaveLength(1); // effected exactly once
  });

  it("crash 復原：卡在 sending 的訊息逾時被回收並以相同 key 重送，仍只送一次", async () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const receiver = new FakeClaimReceiver();
    // Simulate: a worker already delivered to the receiver, then crashed before
    // writing the confirmation, leaving the message stuck in "sending".
    receiver.submit("CLAIM-2026-10-B", { amount: 9000 });
    const stuck: OutboxMessage = {
      id: "ob_stuck",
      idempotencyKey: "CLAIM-2026-10-B",
      kind: "claim-submission",
      payload: { amount: 9000 },
      state: "sending",
      attempts: 1,
      maxAttempts: 5,
      createdAt: T0 - 60_000,
      updatedAt: T0 - 60_000,
      nextAttemptAt: T0 - 60_000,
      sendingSince: T0 - 60_000, // older than sendTimeoutMs
    };
    store.put(stuck);

    const sender: Sender = {
      async send(m) {
        const r = receiver.submit(m.idempotencyKey, m.payload);
        return { ok: true, duplicate: !r.firstTime };
      },
    };
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 5,
      baseBackoffMs: 1000,
      sendTimeoutMs: 30_000,
    });

    const reaped = outbox.reapTimeouts();
    expect(reaped).toBe(1);
    expect(store.get("ob_stuck")!.state).toBe("failed");

    clock.advance(5000);
    await outbox.dispatchDue();

    expect(store.get("ob_stuck")!.state).toBe("confirmed");
    expect(receiver.filings).toHaveLength(1); // still exactly one filing
  });

  it("來源端防重：相同 idempotencyKey 重複 enqueue 只建立一筆", () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const sender: Sender = { async send() { return { ok: true }; } };
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 5,
      baseBackoffMs: 1000,
      sendTimeoutMs: 30_000,
    });

    const a = outbox.enqueue("claim-submission", "CLAIM-DUP", { amount: 1 });
    const b = outbox.enqueue("claim-submission", "CLAIM-DUP", { amount: 1 });
    expect(a.id).toBe(b.id);
    expect(store.all()).toHaveLength(1);
  });

  // --- Codex R3 對抗測試：同 key 不同 payload 不得靜默回舊 ---
  it("同 key 但 payload 不同 → 拋 IdempotencyConflictError(不靜默回舊)", () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const sender: Sender = { async send() { return { ok: true }; } };
    const outbox = new OutboxProcessor(store, sender, clock, { maxAttempts: 5, baseBackoffMs: 1000, sendTimeoutMs: 30_000 });
    outbox.enqueue("claim-submission", "CLAIM-X", { amount: 1000 });
    expect(() => outbox.enqueue("claim-submission", "CLAIM-X", { amount: 9999 })).toThrow(/idempotency conflict/);
  });

  it("buildIdempotencyKey 含 tenant/kind/destination/businessId/version", () => {
    const k = buildIdempotencyKey({ tenant: "A", kind: "claim", destination: "LTC-FeeAudit", businessId: "C-123", version: 2 });
    expect(k).toBe("A|claim|LTC-FeeAudit|C-123|2");
  });
});
