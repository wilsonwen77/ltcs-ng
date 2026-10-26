import type IORedis from "ioredis";

/**
 * 跨 process 分散式鎖（per-tenant）。用途：多 process/pod 同時對【同一租戶】reconcile 時，
 * 把「讀權威快照 → reconcile → close-stale」整段臨界區序列化，避免「A 用舊快照 close-stale
 * 掉 B 剛 upsert 的 key」這類跨 process 競態（in-process 的 runExclusivePerTenant 擋不到跨 process）。
 *
 * ⚠️ 誠實限制（重要）：這是【盡力而為】的 TTL 鎖（Redis SET NX PX）。它能擋住【常見】的近同時併發，
 * 但 TTL 鎖在「持鎖者 STW/GC/排程暫停超過 TTL」時【無法保證互斥】——鎖會過期、第二者取得鎖，兩者可能
 * 同時進臨界區。要【嚴格】正確需 fencing token（單調遞增，store 端拒絕舊 token 的寫入）或單寫者基礎設施；
 * RedisFlagStore 目前不檢查 fencing token，故本鎖定位為「大幅降低競態」而非「數學上保證互斥」（見殘留）。
 * 單機部署用單 process 即可免此問題；多 replica 時本鎖為過渡方案。
 */
export interface DistributedLock {
  /** 取鎖：成功回 token（釋放時驗證用），失敗（他人持有）回 null。不阻塞、不重試。 */
  acquire(key: string, ttlMs: number): Promise<string | null>;
  /** 釋放：僅當 key 的值等於 token 才刪（Lua 原子；避免 TTL 過期後誤刪他人取得的鎖）。回是否真的釋放。 */
  release(key: string, token: string): Promise<boolean>;
}

// 釋放原子化：GET==token 才 DEL，否則 no-op（擋「我的鎖已過期、別人已持有」時的誤刪）。
const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class RedisDistributedLock implements DistributedLock {
  private readonly redis: IORedis;
  constructor(redis: IORedis) {
    this.redis = redis;
  }

  async acquire(key: string, ttlMs: number): Promise<string | null> {
    if (!Number.isInteger(ttlMs) || ttlMs <= 0) throw new Error("DistributedLock.acquire: ttlMs 必須為正整數毫秒");
    // 唯一 token：pid + 高精度時間 + 隨機；跨 process 不可能碰撞。
    const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const res = await this.redis.set(key, token, "PX", ttlMs, "NX");
    return res === "OK" ? token : null;
  }

  async release(key: string, token: string): Promise<boolean> {
    const r = await this.redis.eval(RELEASE_LUA, 1, key, token);
    return r === 1;
  }
}

/** per-tenant 鎖鍵：hash-tag {enc(tenant)} 綁同 slot、encodeURIComponent 杜絕跨租戶鍵碰撞（與 RedisFlagStore 對齊）。 */
export function tenantLockKey(tenant: string, prefix = "ltcs:lock:reconcile"): string {
  return `${prefix}:{${encodeURIComponent(tenant)}}`;
}

/**
 * 在 per-tenant 分散式鎖下執行 fn。取得鎖→跑 fn→finally 釋放（只釋放自己的 token）。
 * 取不到鎖（他 process 持有）→ 回 { ran: false }，不跑 fn（本輪該租戶交給持鎖者；下一輪再試）。
 * ⚠️ 不做鎖續租：若 fn 耗時可能超過 ttlMs，呼叫端須把 ttlMs 設為「穩定大於單輪 reconcile 上限」，
 *    或改用支援 fencing 的機制（見介面說明殘留）。
 */
export async function withTenantLock<T>(
  lock: DistributedLock,
  tenant: string,
  ttlMs: number,
  fn: () => Promise<T>,
  prefix?: string,
): Promise<{ ran: true; result: T } | { ran: false }> {
  const key = tenantLockKey(tenant, prefix);
  const token = await lock.acquire(key, ttlMs);
  if (token === null) return { ran: false };
  try {
    return { ran: true, result: await fn() };
  } finally {
    // 釋放不吞靜默（Codex r1/r2）：(a) release 拋錯→記錄；(b) release 回 false＝key 已非我的 token
    //（TTL 已過期或擁有權已失＝臨界區可能已有他人進入）→同樣記錄，供觀測租約逾時/競態。TTL 仍會自動回收。
    await lock
      .release(key, token)
      .then((released) => {
        if (!released) console.error(`[withTenantLock] release 回 false key=${key}：鎖已非本 token（TTL 過期或擁有權已失，臨界區可能已被他人進入）`);
      })
      .catch((e) => {
        console.error(`[withTenantLock] release 拋錯 key=${key}（將由 TTL 到期自動釋放）：`, e instanceof Error ? e.message : e);
      });
  }
}
