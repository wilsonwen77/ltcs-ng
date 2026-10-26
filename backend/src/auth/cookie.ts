/**
 * 極簡 Cookie 解析 (不引入 cookie-parser 依賴，符合最小代碼紀律)。
 * 僅供讀取 BFF session cookie；只做必要的 decode，不處理複雜屬性。
 */

/** 解析 `Cookie:` 標頭成 name→value；格式錯誤的片段略過 (fail-safe，不丟例外)。 */
export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(rawVal);
    } catch {
      out[name] = rawVal; // decode 失敗時保留原值
    }
  }
  return out;
}

/** 從 Cookie 標頭取指定 session cookie 的值 (不存在回 undefined)。 */
export function readSessionCookie(header: string | undefined | null, cookieName: string): string | undefined {
  const v = parseCookies(header)[cookieName];
  return v && v.trim() !== '' ? v : undefined;
}
