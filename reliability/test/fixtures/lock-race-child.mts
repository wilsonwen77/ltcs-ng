/**
 * 雙 process 併發實證用的 child 程式（repo 可讀 fixture）。
 * 兩個此程式同時跑、搶【同一租戶】的分散式鎖；用 Redis 計數器量「同時進臨界區的最大併發數」：
 *   - 有鎖（USE_LOCK=1）：互斥 → maxInflight 應為 1（第二者取不到鎖→skip）。
 *   - 無鎖（USE_LOCK=0，deny-proof）：兩者同時進 → maxInflight 應為 2。
 * 以 START_AT（epoch ms）做 barrier，強制兩 process 在同一瞬間嘗試進臨界區，使併發可重現、非靠運氣。
 * 用法：環境變數 REDIS_URL / TENANT / LOCK_PREFIX / INFLIGHT_KEY / MAXSEEN_KEY / HOLD_MS / START_AT / USE_LOCK。
 * stdout 末行印 `RESULT ran=<true|false>`。
 */
import { createConnection } from "../../src/runtime/bullmq/connection";
import { RedisDistributedLock, withTenantLock } from "../../src/runtime/distributedLock";

const env = (k: string): string => {
  const v = process.env[k];
  if (v === undefined || v === "") throw new Error(`missing env ${k}`);
  return v;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 進臨界區就 INCR inflight、把 maxseen 更新為目前最大、持有 HOLD_MS、再 DECR。原子更新 maxseen 以 Lua。
const MAX_LUA = `local m = tonumber(redis.call('get', KEYS[1]) or '0'); if tonumber(ARGV[1]) > m then redis.call('set', KEYS[1], ARGV[1]) end; return 1`;

async function main() {
  const redis = createConnection();
  const lock = new RedisDistributedLock(redis);
  const TENANT = env("TENANT");
  const LOCK_PREFIX = env("LOCK_PREFIX");
  const INFLIGHT_KEY = env("INFLIGHT_KEY");
  const MAXSEEN_KEY = env("MAXSEEN_KEY");
  const HOLD_MS = Number(env("HOLD_MS"));
  const START_AT = Number(env("START_AT"));
  const useLock = env("USE_LOCK") === "1";

  const critical = async (): Promise<void> => {
    const n = await redis.incr(INFLIGHT_KEY); // 進入臨界區：目前同時在內的數量
    await redis.eval(MAX_LUA, 1, MAXSEEN_KEY, String(n)); // 記錄史上最大併發
    await sleep(HOLD_MS); // 持有臨界區，讓併發重現
    await redis.decr(INFLIGHT_KEY); // 離開
  };

  // barrier：兩 process 都睡到 START_AT 才同時嘗試進臨界區。
  const wait = START_AT - Date.now();
  if (wait > 0) await sleep(wait);

  let ran = true;
  if (useLock) {
    const outcome = await withTenantLock(lock, TENANT, HOLD_MS * 4, critical, LOCK_PREFIX);
    ran = outcome.ran;
  } else {
    await critical();
  }

  redis.disconnect();
  process.stdout.write(`RESULT ran=${ran}\n`);
}

main().catch((e) => {
  process.stderr.write(`CHILD_ERROR ${e?.stack || e}\n`);
  process.exitCode = 1;
});
