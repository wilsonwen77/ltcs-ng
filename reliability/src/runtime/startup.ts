import { inspectRedis, decideStartup, redisUrl, type RedisInspection } from "./bullmq/connection";

/**
 * 啟動守門接線（fail-closed）：檢查連到的 Redis，決定拒啟 / 警告 / 放行。
 *   - reject（不可達 / 版本 < 5）：記錯誤、設 process.exitCode=1、回 false（呼叫端應中止、不建 queue）。
 *   - ok + warn（AOF 未開）：記警告、回 true。
 *   - ok：回 true。
 *
 * inspect / logger / url 可注入，讓三分支（含 reject→exit1）能用假 RedisInspection 做回歸測試，
 * 不需真 Redis、也不需執行整個 main()（Codex Gate：守門接線本身必須被測，刪掉要會紅）。
 */
export async function ensureRedisReadyOrExit(
  logger: Pick<Console, "error" | "warn"> = console,
  inspect: () => Promise<RedisInspection> = () => inspectRedis(),
  url: () => string = redisUrl,
): Promise<boolean> {
  const decision = decideStartup(await inspect(), url());
  if (decision.action === "reject") {
    logger.error(`[reliability] ${decision.reason} 拒絕啟動。`);
    process.exitCode = 1;
    return false;
  }
  if (decision.warn) logger.warn(`[reliability] ⚠️ ${decision.warn}`);
  return true;
}
