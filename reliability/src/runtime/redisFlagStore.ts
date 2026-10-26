import type IORedis from "ioredis";
import type { Flag, FlagSeverity } from "../domain/scheduler/flags";
import type { AsyncFlagStore } from "./fhir/fhirFlagSink";

// resolve 原子化：SREM 成功才把 HASH status 設 inactive（一步、同交易）。
// KEYS[1]=active SET、KEYS[2]=flag HASH、ARGV[1]=dedupeKey(SET 成員)。
const RESOLVE_LUA = `
if redis.call('SREM', KEYS[1], ARGV[1]) == 1 then
  redis.call('HSET', KEYS[2], 'status', 'inactive')
  return 1
end
return 0
`;

/**
 * Redis 持久告警儲存（AsyncFlagStore 的 Redis 實作）。本類只保證「把告警寫入 Redis」；
 * 「正常重啟不丟」取決於【部署】是否開啟 AOF/RDB 持久化（本類不強制 AOF）——在 compose 已開 AOF 下，
 * ops 級實證：寫入→docker restart 該 Redis→資料仍在（run_id 真 cycle）。硬斷電/SIGKILL/備份還原不在此保證內。
 *
 * 每個實例綁定「某一租戶」（tenant 為唯一真相錨，與 reconcileToStore 的逐筆重驗對齊）。
 * 鍵以 hash tag {tenant} 綁同一 slot（相容 Cluster）、天然 per-tenant：
 *   ltcs:flag:{<tenant>}:<dedupeKey>  (HASH) 單筆告警；status=active|inactive，createdAt 首見保留
 *   ltcs:flags:active:{<tenant>}      (SET)  目前 active 的 dedupeKey 集合（snapshot 用）
 *
 * 單機 Redis 的 snapshot 以 SMEMBERS 取全集＝天然完整（無分頁）；AOF noeviction 下不丟鍵。
 */
export class RedisFlagStore implements AsyncFlagStore {
  readonly tenant: string;
  private readonly redis: IORedis;
  private readonly prefix: string;

  constructor(redis: IORedis, tenant: string, prefix = "ltcs:flag") {
    if (!tenant) throw new Error("RedisFlagStore: tenant 不可為空");
    this.redis = redis;
    this.tenant = tenant;
    this.prefix = prefix;
  }

  // 🔴 tenant 與 dedupeKey 都 encodeURIComponent（Codex Critical）：escape 掉 { } : 等結構字元，
  // 任何特殊 tenant/dedupeKey 都不可能映射到別組的鍵＝杜絕跨租戶 key 碰撞。hash tag {enc(tenant)}
  // 仍綁同一 Cluster slot。
  private flagKey(dedupeKey: string): string {
    return `${this.prefix}:{${encodeURIComponent(this.tenant)}}:${encodeURIComponent(dedupeKey)}`;
  }
  // protected（非 private）：僅為讓測試以子類覆寫成「非租戶限定」的壞 store 作常駐陰性對照，
  // 證明「拿掉租戶限定會真的跨租戶誤關、而本實作不會」。正常碼一律走此租戶限定版本。
  protected activeSetKey(): string {
    return `${this.prefix}s:active:{${encodeURIComponent(this.tenant)}}`;
  }

  async upsert(flag: Flag): Promise<{ created: boolean; id?: string }> {
    const k = this.flagKey(flag.dedupeKey);
    const existed = (await this.redis.exists(k)) === 1;
    const m = this.redis.multi();
    // createdAt 首見保留：僅在鍵不存在時寫入（HSETNX）。
    m.hsetnx(k, "createdAt", String(flag.createdAt));
    m.hset(k, {
      dedupeKey: flag.dedupeKey,
      status: "active",
      subject: flag.subject,
      code: flag.code,
      severity: flag.severity,
      message: flag.message,
      data: JSON.stringify(flag.data ?? null),
    });
    m.sadd(this.activeSetKey(), flag.dedupeKey);
    const res = await m.exec();
    // fail-closed（Codex r3 Major）：不吞 multi 子命令錯誤——任一失敗（如 active key 型別錯誤導致
    // SADD 失敗）就丟，避免「hash 已寫 active 但索引缺」的半成功卻回報 created:true。
    if (res === null) throw new Error("RedisFlagStore.upsert: transaction aborted (WATCH conflict)");
    for (const [err] of res) {
      if (err) throw new Error(`RedisFlagStore.upsert: subcommand failed: ${err.message}`);
    }
    return { created: !existed };
  }

  async resolve(dedupeKey: string): Promise<boolean> {
    // 單一 Lua 原子完成（Codex r2 Major）：SREM 成功(==1)才 HSET status=inactive，一步到位，
    // 杜絕「SREM 與 HSET 之間崩潰 → SET/HASH 不一致」；並發也只有一個得 1。KEYS 共用 hash tag 同 slot。
    const r = await this.redis.eval(RESOLVE_LUA, 2, this.activeSetKey(), this.flagKey(dedupeKey), dedupeKey);
    return r === 1;
  }

  async snapshot(): Promise<Flag[]> {
    const keys = await this.redis.smembers(this.activeSetKey());
    if (keys.length === 0) return [];
    const pipe = this.redis.pipeline();
    for (const dk of keys) pipe.hgetall(this.flagKey(dk));
    const results = await pipe.exec();
    if (results === null) throw new Error("RedisFlagStore.snapshot: pipeline returned null");
    const flags: Flag[] = [];
    for (let i = 0; i < results.length; i++) {
      const [err, h] = results[i]!;
      const member = keys[i]!;
      // fail-closed（Codex Major）：任一 HGETALL 指令錯誤（如 WRONGTYPE）→ 丟，不吞、不交部分快照。
      if (err) throw new Error(`RedisFlagStore.snapshot: HGETALL error: ${err.message}`);
      const hash = h as Record<string, string> | null;
      // active SET 成員必須有對應 active hash、且 hash 內 dedupeKey 必須【等於索引成員】（Codex r2：
      // 索引成員 A 但 hash 內 dedupeKey=B → 否則 close-stale 會關錯）；缺/不符/非 active＝不一致 → 丟。
      if (!hash || hash.dedupeKey !== member || hash.status !== "active") {
        throw new Error(`RedisFlagStore.snapshot: active index/hash inconsistency for member ${member}`);
      }
      flags.push(this.fromHash(hash));
    }
    return flags;
  }

  private fromHash(h: Record<string, string>): Flag {
    let data: Record<string, unknown> | undefined;
    try {
      const parsed = h.data ? JSON.parse(h.data) : null;
      data = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      data = undefined;
    }
    const sev = h.severity ?? "";
    return {
      dedupeKey: h.dedupeKey ?? "",
      subject: h.subject ?? "",
      code: h.code ?? "",
      severity: (["info", "warning", "critical"].includes(sev) ? sev : "info") as FlagSeverity,
      message: h.message ?? "",
      createdAt: Number.isFinite(Number(h.createdAt)) ? Number(h.createdAt) : 0,
      ...(data ? { data } : {}),
    };
  }

  /** 測試/維運：清掉本租戶【所有】告警 hash（active+inactive，以 SCAN 掃前綴）與 active 集。 */
  async reset(): Promise<void> {
    // 🔴 escape Redis glob 字元（Codex r4 Major）：encodeURIComponent 不會 escape '*'，若不處理，
    // tenant="a*" 的 pattern 會把 '*' 當萬用字元而匹配到 tenant="abc" 的鍵 → 跨租戶誤刪。
    // 對 pattern 的【字面部分】(prefix + encoded tenant) 做 glob 轉義；尾端 '*' 才是刻意萬用字元。
    const escGlob = (s: string): string => s.replace(/[\\*?[\]^-]/g, (c) => `\\${c}`);
    const pattern = `${escGlob(this.prefix)}:{${escGlob(encodeURIComponent(this.tenant))}}:*`;
    let cursor = "0";
    do {
      const [next, batch] = await this.redis.scan(cursor, "MATCH", pattern, "COUNT", 200);
      cursor = next;
      if (batch.length > 0) await this.redis.del(...batch);
    } while (cursor !== "0");
    await this.redis.del(this.activeSetKey());
  }
}
