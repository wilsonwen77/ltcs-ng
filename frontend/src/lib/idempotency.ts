// 內容導向冪等鍵（共用）：同內容同鍵、內容變換鍵。
// 🔴 fail-closed（Codex 退修）：一律用 SHA-256(256-bit 密碼學摘要)；無 crypto.subtle 即拋錯，
//    不靜默降級為非密碼學雜湊（避免弱鍵碰撞使不同請求被誤去重）。
// 產出符合契約 [A-Za-z0-9._:-]{1,200}。

/** 穩定序列化（鍵排序遞迴），使相同內容產生相同字串。 */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
}

/** 內容導向冪等鍵：prefix-<SHA-256 hex>。無 crypto.subtle → 拋錯（fail-closed）。 */
export async function contentIdempotencyKey(prefix: string, body: unknown): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (!subtle) throw new Error('idempotency: 環境缺 SHA-256(crypto.subtle)，拒絕以弱鍵送出');
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(stableStringify(body)));
  const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}
