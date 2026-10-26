/**
 * 月度成本硬閘（金流紅線，Wilson 2026-10-26：月上限 US$20、不得靜默超支）。
 *
 * 語義（C2 修正後，保守計費）：呼叫付費 API 前以 {@link CostGate.reserveOnce} 依 jobId 原子預留估價：
 *  - 本月已花 + 估價 > 上限 → 不記入、allowed=false（fail-closed，呼叫端不得外呼）。
 *  - 同一 jobId 已計費過 → 冪等回 allowed=true、**不重複扣**（避免 worker 重試重複計費）。
 * **一經預留成功即保守計入、不退款**——即使 transport 模糊失敗（請求可能已送達遠端/已計費），
 * 寧可多算不可少算（推翻先前「失敗全退→重試靜默超支」的 C2 缺陷）。
 * 用量持久化（RedisCostGate：AOF 的 Redis，重啟不丟）。
 */

/** 月份鍵 YYYY-MM（UTC）；可注入 clock 供測試。 */
export function periodOf(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export interface SpendDecision {
  allowed: boolean;
  period: string;
  spentUsd: number;   // 決策後本月累計（含本次預留）
  limitUsd: number;
}

export interface CostGate {
  readonly limitUsd: number;
  /** 原子：本月已花 + estimate <= limit → 記入並 allowed=true；否則不記入、allowed=false。 */
  reserve(estimateUsd: number): Promise<SpendDecision>;
  /**
   * 冪等預留：同 jobId 已計費→回 allowed=true 不重複扣；否則同 reserve。
   * 一經計入不退款（保守）。供付費呼叫路徑使用。
   */
  reserveOnce(jobId: string, estimateUsd: number): Promise<SpendDecision>;
  /** 當月已花（USD）。 */
  spent(): Promise<number>;
}

/** 測試／無 Redis 用：行程內累計（不跨重啟持久化）。 */
export class InMemoryCostGate implements CostGate {
  private readonly store = new Map<string, number>();
  private readonly charged = new Set<string>();
  constructor(readonly limitUsd: number, private readonly clock: () => Date = () => new Date()) {}

  private key() { return periodOf(this.clock()); }

  async reserve(estimateUsd: number): Promise<SpendDecision> {
    const p = this.key();
    const cur = this.store.get(p) ?? 0;
    const next = round4(cur + Math.max(0, estimateUsd));
    if (next > this.limitUsd) {
      return { allowed: false, period: p, spentUsd: cur, limitUsd: this.limitUsd };
    }
    this.store.set(p, next);
    return { allowed: true, period: p, spentUsd: next, limitUsd: this.limitUsd };
  }

  async reserveOnce(jobId: string, estimateUsd: number): Promise<SpendDecision> {
    const p = this.key();
    const ck = `${p}:${jobId}`;
    if (this.charged.has(ck)) {
      return { allowed: true, period: p, spentUsd: this.store.get(p) ?? 0, limitUsd: this.limitUsd };
    }
    const d = await this.reserve(estimateUsd);
    if (d.allowed) this.charged.add(ck);
    return d;
  }

  async spent(): Promise<number> {
    return this.store.get(this.key()) ?? 0;
  }
}

/** ioredis 的最小子集（便於注入/測試，不綁死型別）。 */
export interface RedisLike {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  get(key: string): Promise<string | null>;
}

/**
 * 持久化成本閘（正式用）。以 Lua 原子保證「檢查+計費+冪等標記」無競態。
 * cost key = ocr:cost:YYYY-MM；charged key = ocr:charged:YYYY-MM:jobId。達上限不回退、不外呼＝寧早停。
 */
export class RedisCostGate implements CostGate {
  private static readonly TTL = 5529600; // ~64 天，涵蓋月界

  private static readonly RESERVE_LUA = `
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
local est = tonumber(ARGV[1])
local lim = tonumber(ARGV[2])
local nxt = cur + est
if nxt > lim then return {0, tostring(cur)} end
redis.call('INCRBYFLOAT', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return {1, tostring(nxt)}`;

  // 冪等：charged key 已存在→不重複扣；否則檢查上限、計費、設 charged。全程原子。
  private static readonly RESERVE_ONCE_LUA = `
if redis.call('EXISTS', KEYS[2]) == 1 then
  return {1, tostring(tonumber(redis.call('GET', KEYS[1]) or '0'))}
end
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
local est = tonumber(ARGV[1])
local lim = tonumber(ARGV[2])
local nxt = cur + est
if nxt > lim then return {0, tostring(cur)} end
redis.call('INCRBYFLOAT', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('SET', KEYS[2], '1')
redis.call('EXPIRE', KEYS[2], ARGV[3])
return {1, tostring(nxt)}`;

  constructor(
    private readonly redis: RedisLike,
    readonly limitUsd: number,
    private readonly keyPrefix = 'ocr:cost:',
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private costKey() { return this.keyPrefix + periodOf(this.clock()); }
  private chargedKey(jobId: string) { return `ocr:charged:${periodOf(this.clock())}:${jobId}`; }

  async reserve(estimateUsd: number): Promise<SpendDecision> {
    const p = periodOf(this.clock());
    const est = Math.max(0, estimateUsd);
    const res = (await this.redis.eval(RedisCostGate.RESERVE_LUA, 1, this.costKey(), est, this.limitUsd, RedisCostGate.TTL)) as [number, string];
    return { allowed: Number(res[0]) === 1, period: p, spentUsd: round4(Number(res[1])), limitUsd: this.limitUsd };
  }

  async reserveOnce(jobId: string, estimateUsd: number): Promise<SpendDecision> {
    const p = periodOf(this.clock());
    const est = Math.max(0, estimateUsd);
    const res = (await this.redis.eval(
      RedisCostGate.RESERVE_ONCE_LUA, 2, this.costKey(), this.chargedKey(jobId), est, this.limitUsd, RedisCostGate.TTL,
    )) as [number, string];
    return { allowed: Number(res[0]) === 1, period: p, spentUsd: round4(Number(res[1])), limitUsd: this.limitUsd };
  }

  async spent(): Promise<number> {
    return round4(Number((await this.redis.get(this.costKey())) ?? '0'));
  }
}

function round4(n: number): number { return Math.round(n * 1e4) / 1e4; }
