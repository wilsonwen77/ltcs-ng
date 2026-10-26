import { describe, it, expect } from "vitest";
import { FakeClock } from "../src/domain/clock";
import { InMemoryOutboxStore } from "../src/domain/outbox/store";
import { OutboxProcessor } from "../src/domain/outbox/processor";
import type { Sender } from "../src/domain/outbox/types";

const T0 = 1_760_000_000_000;

describe("outbox — retry / DLQ (死信)", () => {
  it("retryable 錯誤重試到上限後進 DLQ", async () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    let calls = 0;
    const sender: Sender = {
      async send() {
        calls += 1;
        return { ok: false, retryable: true, error: "downstream-5xx" };
      },
    };
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 3,
      baseBackoffMs: 1000,
      sendTimeoutMs: 30_000,
    });

    const msg = outbox.enqueue("claim-submission", "CLAIM-FAIL", { amount: 1 });

    // Attempt 1 -> failed (backoff 1000)
    await outbox.dispatchDue();
    expect(store.get(msg.id)!.state).toBe("failed");
    // Attempt 2 -> failed (backoff 2000)
    clock.advance(1000);
    await outbox.dispatchDue();
    expect(store.get(msg.id)!.state).toBe("failed");
    // Attempt 3 -> attempts == maxAttempts -> dead
    clock.advance(2000);
    await outbox.dispatchDue();

    const dead = store.get(msg.id)!;
    expect(dead.state).toBe("dead");
    expect(dead.attempts).toBe(3);
    expect(calls).toBe(3);
    expect(store.dead()).toHaveLength(1);
    expect(store.dead()[0]!.idempotencyKey).toBe("CLAIM-FAIL");
  });

  it("non-retryable 錯誤第一次即進 DLQ", async () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const sender: Sender = {
      async send() {
        return { ok: false, retryable: false, error: "schema-rejected" };
      },
    };
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 5,
      baseBackoffMs: 1000,
      sendTimeoutMs: 30_000,
    });

    const msg = outbox.enqueue("claim-submission", "CLAIM-BAD", { amount: 1 });
    await outbox.dispatchDue();

    expect(store.get(msg.id)!.state).toBe("dead");
    expect(store.get(msg.id)!.attempts).toBe(1);
    expect(store.dead()).toHaveLength(1);
  });

  it("thrown exception 視為 retryable", async () => {
    const clock = new FakeClock(T0);
    const store = new InMemoryOutboxStore();
    const sender: Sender = {
      async send() {
        throw new Error("ECONNRESET");
      },
    };
    const outbox = new OutboxProcessor(store, sender, clock, {
      maxAttempts: 2,
      baseBackoffMs: 500,
      sendTimeoutMs: 30_000,
    });

    const msg = outbox.enqueue("claim-submission", "CLAIM-THROW", { amount: 1 });
    await outbox.dispatchDue();
    expect(store.get(msg.id)!.state).toBe("failed");
    expect(store.get(msg.id)!.lastError).toBe("ECONNRESET");

    clock.advance(500);
    await outbox.dispatchDue();
    expect(store.get(msg.id)!.state).toBe("dead");
  });
});
