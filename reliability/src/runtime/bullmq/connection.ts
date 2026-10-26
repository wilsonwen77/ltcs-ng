import IORedis, { type RedisOptions } from "ioredis";

/**
 * Redis connection for BullMQ.
 *
 * 預設指向 **16379**（compose 的 ltcsng-redis，已開 AOF），而不是 6379——因為這台 host 的
 * 原生 6379 是另一顆 redis-server.exe v3.0.504（無 AOF、且 < BullMQ 需求的 5.0.0）。若預設留
 * 6379，部署沒設 env 就會「靜默連到壞的那顆」，BullMQ 行為不可預期（Codex/Lane-I Gate7 發現）。
 * 讓「沒設 REDIS_URL ＝ 連對的那顆」。正式環境仍應顯式注入 REDIS_URL。
 * BullMQ requires maxRetriesPerRequest = null on the shared connection.
 */
export function redisUrl(): string {
  return process.env.REDIS_URL ?? "redis://127.0.0.1:16379";
}

export function createConnection(extra?: RedisOptions): IORedis {
  return new IORedis(redisUrl(), { maxRetriesPerRequest: null, ...extra });
}

export interface RedisInspection {
  reachable: boolean;
  version?: string;
  major?: number;
  /** BullMQ 需要 Redis >= 5.0.0。 */
  bullmqCompatible: boolean;
  /** appendonly=yes 才有「Redis 重啟不丟」的 AOF 持久保證。 */
  aofEnabled: boolean;
  tcpPort?: string;
  error?: string;
}

/**
 * 連線並查 Redis 的版本與 AOF 設定。測試可據此 self-skip、runtime 可據此拒啟/警告。
 * 連不到、版本太舊都不丟例外，回傳結構化結果（fail-closed by reporting）。
 */
export async function inspectRedis(timeoutMs = 1500): Promise<RedisInspection> {
  const client = new IORedis(redisUrl(), {
    maxRetriesPerRequest: 1,
    connectTimeout: timeoutMs,
    commandTimeout: timeoutMs,
    // enableReadyCheck:false → connect() 不等 Redis 的 ready 握手（假伺服器只接 TCP、不回協定時會卡在 ready）。
    enableReadyCheck: false,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: () => null,
  });
  // 吞掉連線錯誤事件，避免 Redis 不可達時 ioredis 噴 "Unhandled error event" 污染輸出；
  // 我們以 connect()/命令的 try/catch + 整體 deadline 判定結果（Codex Minor）。
  client.on("error", () => {});

  const work = (async (): Promise<RedisInspection> => {
    try {
      await client.connect();
      if ((await client.ping()) !== "PONG") return { reachable: false, bullmqCompatible: false, aofEnabled: false };
      const server = await client.info("server");
      const version = /redis_version:([^\r\n]+)/.exec(server)?.[1];
      const tcpPort = /tcp_port:([^\r\n]+)/.exec(server)?.[1];
      const major = version ? Number(version.split(".")[0]) : 0;
      let aofEnabled = false;
      try {
        const got = (await client.config("GET", "appendonly")) as unknown as string[];
        aofEnabled = got?.[1] === "yes";
      } catch {
        aofEnabled = false; // CONFIG GET 被禁用時當作未知/未開
      }
      return { reachable: true, version, major, bullmqCompatible: major >= 5, aofEnabled, tcpPort };
    } catch (e) {
      return { reachable: false, bullmqCompatible: false, aofEnabled: false, error: e instanceof Error ? e.message : String(e) };
    }
  })();

  // 整體 deadline 保底：假 Redis「接受連線但不回協定」時，commandTimeout/connectTimeout 不一定能
  // 中止 ready/ping，故以 Promise.race 保證【有界返回】，絕不永遠卡住（Codex 揪的 hang）。
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<RedisInspection>((resolve) => {
    timer = setTimeout(
      () => resolve({ reachable: false, bullmqCompatible: false, aofEnabled: false, error: `inspect timeout after ${timeoutMs}ms` }),
      timeoutMs + 500,
    );
  });

  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer!);
    client.disconnect();
  }
}

/**
 * Liveness + capability probe so integration tests can self-skip when Redis is
 * unreachable OR too old. BullMQ requires Redis >= 5.0.0.
 */
export async function probeRedis(timeoutMs = 1500): Promise<boolean> {
  const info = await inspectRedis(timeoutMs);
  return info.reachable && info.bullmqCompatible;
}

export interface StartupDecision {
  action: "reject" | "ok";
  /** reject 時的錯誤訊息。 */
  reason?: string;
  /** ok 但有風險時的警告（例如 AOF 未開）。 */
  warn?: string;
}

/**
 * 純函式啟動守門判定（可注入 RedisInspection 做回歸測試，不需真 Redis）：
 *   不可達 / 版本 < 5 → reject（拒啟）；可用但 AOF 未開 → ok + warn；皆正常 → ok。
 */
export function decideStartup(info: RedisInspection, url: string): StartupDecision {
  if (!info.reachable) {
    return { action: "reject", reason: `Redis not reachable at ${url}: ${info.error ?? "no PONG"}` };
  }
  if (!info.bullmqCompatible) {
    return {
      action: "reject",
      reason:
        `Redis at ${url} is v${info.version} (tcp_port=${info.tcpPort}); BullMQ needs >= 5.0.0. ` +
        `提示：host 原生 6379 是舊版無 AOF，請連 docker 的 16379（設 REDIS_URL）。`,
    };
  }
  if (!info.aofEnabled) {
    return {
      action: "ok",
      warn: `Redis at ${url} appendonly 未開；durable store 無「Redis 重啟不丟」保證，生產請開 AOF（appendonly yes）。`,
    };
  }
  return { action: "ok" };
}
