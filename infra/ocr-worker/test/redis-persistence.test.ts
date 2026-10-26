import { describe, it, expect } from 'vitest';
import { RedisCostGate, RedisLike } from '../src/cost-gate';

/**
 * 以 in-memory mock 複製 Lua 的「檢查+計費+冪等標記」語義，驗 RedisCostGate 的 JS 包裝
 * （key 組裝、numKeys 分派、結果解析、冪等）。真 Redis Lua 執行待整合環境（殘留）。
 */
class MockRedis implements RedisLike {
  store = new Map<string, string>();
  async get(k: string) { return this.store.get(k) ?? null; }
  async eval(_script: string, numKeys: number, ...args: (string | number)[]) {
    if (numKeys === 1) {
      const [costKey, est, lim] = args as [string, number, number];
      const cur = Number(this.store.get(costKey) ?? '0');
      const nxt = cur + Number(est);
      if (nxt > Number(lim)) return [0, String(cur)];
      this.store.set(costKey, String(nxt));
      return [1, String(nxt)];
    }
    const [costKey, chargedKey, est, lim] = args as [string, string, number, number];
    if (this.store.has(chargedKey)) return [1, String(Number(this.store.get(costKey) ?? '0'))];
    const cur = Number(this.store.get(costKey) ?? '0');
    const nxt = cur + Number(est);
    if (nxt > Number(lim)) return [0, String(cur)];
    this.store.set(costKey, String(nxt));
    this.store.set(chargedKey, '1');
    return [1, String(nxt)];
  }
}

describe('RedisCostGate（持久化成本閘，mock Lua 語義）', () => {
  const clock = () => new Date('2026-10-26T00:00:00Z');

  it('reserve 累加並以 ocr:cost:YYYY-MM 持久化', async () => {
    const r = new MockRedis();
    const gate = new RedisCostGate(r, 20, 'ocr:cost:', clock);
    expect((await gate.reserve(5)).allowed).toBe(true);
    expect(await gate.spent()).toBeCloseTo(5, 4);
    expect(r.store.get('ocr:cost:2026-10')).toBe('5');
  });

  it('超額 deny、不記入', async () => {
    const r = new MockRedis();
    const gate = new RedisCostGate(r, 20, 'ocr:cost:', clock);
    await gate.reserve(20);
    const d = await gate.reserve(0.01);
    expect(d.allowed).toBe(false);
    expect(await gate.spent()).toBeCloseTo(20, 4);
  });

  it('reserveOnce 冪等：同 jobId 重試不重複扣（charged key 持久化）', async () => {
    const r = new MockRedis();
    const gate = new RedisCostGate(r, 20, 'ocr:cost:', clock);
    await gate.reserveOnce('job-1', 5);
    await gate.reserveOnce('job-1', 5);
    expect(await gate.spent()).toBeCloseTo(5, 4);
    expect(r.store.get('ocr:charged:2026-10:job-1')).toBe('1');
    await gate.reserveOnce('job-2', 5);
    expect(await gate.spent()).toBeCloseTo(10, 4);
  });

  it('reserveOnce 超額時不計費、不設 charged（可日後重試）', async () => {
    const r = new MockRedis();
    const gate = new RedisCostGate(r, 10, 'ocr:cost:', clock);
    await gate.reserveOnce('big', 10);            // 滿
    const d = await gate.reserveOnce('next', 1);  // 超額
    expect(d.allowed).toBe(false);
    expect(r.store.has('ocr:charged:2026-10:next')).toBe(false);
  });
});
