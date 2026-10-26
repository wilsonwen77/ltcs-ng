/**
 * Clock abstraction so time-based reliability logic (scheduler windows, retry
 * backoff, send timeouts) is deterministically testable. Real runtime uses
 * SystemClock; tests use FakeClock to advance time without sleeping.
 */
export interface Clock {
  now(): number;
}

export const SystemClock: Clock = {
  now: () => Date.now(),
};

export class FakeClock implements Clock {
  constructor(private t: number) {}
  now(): number {
    return this.t;
  }
  set(t: number): void {
    this.t = t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

export const MS = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const;
