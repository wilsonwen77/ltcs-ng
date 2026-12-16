/**
 * 🔵 DEMO serve 模式的前端 SPA fallback 路由判斷（純函式，供 main-demo 與測試共用）。
 *
 * 規則：serve 模式下，後端同源同時服務「SPA 靜態前端 + /api 後端」。
 *   - 以 `/api` 或 `/api/...` 開頭的請求 → 交給 Nest（全域前綴 /api）處理，不可被 SPA fallback 吞掉。
 *   - 其餘路徑（前端路由，如 `/`、`/cases`、`/charge-estimate`）→ 回 index.html，交瀏覽器端路由。
 */

/** 非 /api 的路徑（用於 express GET fallback 的 path 比對）。 */
export const NON_API_PATH = /^(?!\/api(?:\/|$)).*/;

/** 此路徑是否應由 SPA fallback 回 index.html（true＝前端路由；false＝交給 /api 後端）。 */
export function isSpaFallbackPath(path: string): boolean {
  return NON_API_PATH.test(path);
}
