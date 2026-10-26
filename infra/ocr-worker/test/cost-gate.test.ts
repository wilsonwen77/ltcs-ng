import { describe, it, expect } from 'vitest';
import { InMemoryCostGate, periodOf } from '../src/cost-gate';

describe('CostGate 月度硬閘（US$20，fail-closed、保守計費、冪等）', () => {
  it('未達上限的預留 allow 並累加', async () => {
    const gate = new InMemoryCostGate(20);
    expect((await gate.reserve(5)).allowed).toBe(true);
    const d2 = await gate.reserve(10);
    expect(d2.allowed).toBe(true);
    expect(d2.spentUsd).toBe(15);
  });

  it('deny：達/超上限的預留被擋，且不記入（spent 不超過上限）', async () => {
    const gate = new InMemoryCostGate(20);
    await gate.reserve(19.99);
    const deny = await gate.reserve(0.02);
    expect(deny.allowed).toBe(false);
    expect(await gate.spent()).toBeCloseTo(19.99, 4);
  });

  it('mutation：剛好等於上限 allow、超一分即 deny（邊界正確，非 off-by-one 放行）', async () => {
    const gate = new InMemoryCostGate(20);
    expect((await gate.reserve(20)).allowed).toBe(true);
    expect((await gate.reserve(0.0001)).allowed).toBe(false);
  });

  it('reserveOnce 冪等：同 jobId 重試不重複扣（保守計費下仍每 job 一次）', async () => {
    const gate = new InMemoryCostGate(20);
    const d1 = await gate.reserveOnce('job-1', 5);
    expect(d1.allowed).toBe(true);
    expect(await gate.spent()).toBe(5);
    const d2 = await gate.reserveOnce('job-1', 5);   // 同 job 重試
    expect(d2.allowed).toBe(true);
    expect(await gate.spent()).toBe(5);              // 不重複扣
    await gate.reserveOnce('job-2', 5);              // 不同 job 才再扣
    expect(await gate.spent()).toBe(10);
  });

  it('跨月歸零（注入 clock）', async () => {
    let now = new Date('2026-10-26T00:00:00Z');
    const gate = new InMemoryCostGate(20, () => now);
    await gate.reserve(20);
    expect(await gate.spent()).toBe(20);
    now = new Date('2026-11-01T00:00:00Z');
    expect(periodOf(now)).toBe('2026-11');
    expect(await gate.spent()).toBe(0);
    expect((await gate.reserve(5)).allowed).toBe(true);
  });
});
