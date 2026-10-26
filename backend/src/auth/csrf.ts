/**
 * CSRF 同源判定 (共用於 guard 與 session 端點)。
 * 伺服器端防線：要求請求的 Origin(或退回 Referer 的 origin) 落在 CORS 白名單內。
 * 瀏覽器在跨站/寫入請求會自動帶 Origin，攻擊者網站的 Origin 不在白名單 → 擋下 (含登入 CSRF)。
 */

/** 取請求來源 origin：優先 Origin 標頭，退回 Referer 的 origin；皆無/解析失敗 → undefined。 */
export function resolveRequestOrigin(
  originHeader: string | undefined | null,
  refererHeader: string | undefined | null,
): string | undefined {
  if (originHeader && originHeader !== 'null') return originHeader;
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 來源是否落在白名單 (fail-closed：無來源或不在白名單 → false)。 */
export function isOriginAllowed(
  originHeader: string | undefined | null,
  refererHeader: string | undefined | null,
  allowed: string[],
): boolean {
  const origin = resolveRequestOrigin(originHeader, refererHeader);
  return !!origin && allowed.includes(origin);
}
