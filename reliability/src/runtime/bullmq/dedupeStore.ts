import { randomUUID } from "node:crypto";
import type IORedis from "ioredis";

/**
 * 下游冪等去重 (Gate#8)。本 outbox 只保證「AT-LEAST-ONCE 送達」：逾時/當機/stalled
 * 會重送，同一 idempotencyKey 可能抵達下游不只一次。要讓「業務效果只生效一次」，
 * 下游必須在「效果落地」時以 idempotencyKey 去重。
 *
 * 設計（Codex R1/R2/R3 複審後修正）：
 *   committed(持久記錄) = 「這筆真的做完了」；lease(短租約，附 owner token) = 「此刻我在做」。
 *   - commit 僅在 effect 成功後寫；失敗/中止 → release，讓 BullMQ 重送重做（不丟）。
 *   - lease 會自動過期：持租約者當機 → 租約到期 → 重送方可重新取得重做。
 *   - lease 帶 owner token，commit/release 以 Lua CAS 只動「自己的」租約，避免誤刪他人。
 *   - 取得租約後【再查一次 committed】，關掉「isCommitted→acquire 之間他人已 commit」的競態。
 *
 * 安全不變項：絕不「先 acquire 成功就讓 job 完成、卻沒做 effect」。取不到租約時 runDownstreamOnce
 *   會【丟 DownstreamBusyError】；呼叫端必須據此把 job【延後重試】（見 outboxQueue 的
 *   createDedupedOutboxWorker：以 moveToDelayed 延到租約 PTTL 之後、不消耗重試額度），
 *   不可當完成、也不可用普通失敗把它過早推進 DLQ。
 *
 * 本 store【不是】end-to-end exactly-once 的保證，而是提供三件事：
 *   (1) 持久重放去重（committed）：已 commit 的重送會被跳過；
 *   (2) 盡力單飛（owner-token 租約 + 取得後再查 committed）；
 *   (3) 消除「先 claim 造成的遺失」。
 * 【已宣告的殘窗】：effect 成功後、commit 前當機／Redis 失敗 → 重送會重做（at-least-once）；
 *   lease 於長 effect 中過期 → 第二個 worker 可能進入並再送一次。故真正 exactly-once 仍需
 *   「下游」在自身交易內對同一 idempotencyKey 原子去重（types.ts 已宣告；PoC 尚未接真下游）。
 */
export interface DedupeStoreOptions {
  /** key 前綴（committed/lease 以 hash tag 綁同一 slot，相容 Redis Cluster）。 */
  prefix?: string;
  /** committed 記錄存活秒數。應 ≥ 業務最大重送/重放視窗。預設 30 天。 */
  committedTtlSeconds?: number;
}

export class DownstreamBusyError extends Error {
  constructor(key: string) {
    super(`downstream busy (lease held) for key=${key}; will retry`);
    this.name = "DownstreamBusyError";
  }
}

// commit：寫 done(帶 TTL)，且只有在 lease 仍是自己的 token 時才刪 lease。回傳 done 是否寫成功。
const COMMIT_LUA = `
local ok = redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
if redis.call('GET', KEYS[2]) == ARGV[2] then
  redis.call('DEL', KEYS[2])
end
if ok then return 1 else return 0 end
`;

// release：只有在 lease 仍是自己的 token 時才刪（owner CAS）。
const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class RedisDedupeStore {
  private readonly prefix: string;
  private readonly committedTtlSeconds: number;

  constructor(private readonly redis: IORedis, opts: DedupeStoreOptions = {}) {
    this.prefix = opts.prefix ?? "ltcs:dedupe:";
    this.committedTtlSeconds = opts.committedTtlSeconds ?? 30 * 24 * 60 * 60;
  }

  // hash tag {key} 讓 done/lease 落同一 Cluster slot（單機也相容）。
  private doneKey(key: string): string {
    return `${this.prefix}done:{${key}}`;
  }
  private leaseKey(key: string): string {
    return `${this.prefix}lease:{${key}}`;
  }

  private assertKey(key: string): void {
    // 空 key 會讓 hash tag 變成無效的 "{}"（Cluster 可能跨 slot）；也代表呼叫端漏組 idempotencyKey。
    if (!key) throw new Error("RedisDedupeStore: idempotencyKey 不可為空");
  }

  /** lease 剩餘毫秒（供 busy 延後重試對齊）。-2=不存在、-1=無 TTL。 */
  async leasePttl(key: string): Promise<number> {
    this.assertKey(key);
    return this.redis.pttl(this.leaseKey(key));
  }

  /** 是否已持久記錄為「做過」。做過就該跳過副作用。 */
  async isCommitted(key: string): Promise<boolean> {
    this.assertKey(key);
    return (await this.redis.exists(this.doneKey(key))) === 1;
  }

  /**
   * 取得短期處理租約（並行防重）。回傳 owner token（成功）或 null（此刻他人持有）。
   * 租約在 leaseMs 後自動過期，持租約者當機時不會永久卡住或遺失。
   */
  async acquire(key: string, leaseMs: number): Promise<string | null> {
    this.assertKey(key);
    const token = randomUUID();
    const res = await this.redis.set(this.leaseKey(key), token, "PX", leaseMs, "NX");
    return res === "OK" ? token : null;
  }

  /** 效果成功後呼叫：原子寫 done，並（只在租約仍為自己時）釋放租約。 */
  async commit(key: string, token: string): Promise<void> {
    this.assertKey(key);
    await this.redis.eval(COMMIT_LUA, 2, this.doneKey(key), this.leaseKey(key), String(this.committedTtlSeconds), token);
  }

  /** 效果失敗/中止時呼叫：只釋放自己的租約，讓後續重送可重新取得重做。 */
  async release(key: string, token: string): Promise<void> {
    this.assertKey(key);
    await this.redis.eval(RELEASE_LUA, 1, this.leaseKey(key), token);
  }

  /** 測試/維運用：清掉去重記錄與租約。 */
  async reset(key: string): Promise<void> {
    this.assertKey(key);
    await this.redis.del(this.doneKey(key), this.leaseKey(key));
  }
}

/**
 * 以安全序列執行一次下游副作用，所有下游路徑（runtime、測試）都應走這支：
 *   committed? → 跳過；取不到租約 → 丟 DownstreamBusyError(交 BullMQ 重試)；
 *   取得租約後【再查 committed】→ 做 effect → 成功才 commit；失敗 → release 後 rethrow。
 * @returns "effected"=這次真的做了；"duplicate"=先前已做過(跳過)。
 * @throws DownstreamBusyError 此刻他人持租約；呼叫端不得吞掉——讓 job 重試，絕不可當完成。
 */
export async function runDownstreamOnce(
  dedupe: RedisDedupeStore,
  key: string,
  leaseMs: number,
  effect: () => Promise<void>,
): Promise<"effected" | "duplicate"> {
  if (await dedupe.isCommitted(key)) return "duplicate";
  const token = await dedupe.acquire(key, leaseMs);
  if (!token) throw new DownstreamBusyError(key);
  try {
    // 取得租約後再查一次：關掉 isCommitted→acquire 之間他人已 commit 的競態。
    if (await dedupe.isCommitted(key)) {
      await dedupe.release(key, token);
      return "duplicate";
    }
    await effect();
    await dedupe.commit(key, token);
    return "effected";
  } catch (e) {
    await dedupe.release(key, token);
    throw e;
  }
}
