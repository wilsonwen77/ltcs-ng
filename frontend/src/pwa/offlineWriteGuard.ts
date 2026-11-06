// T1 離線寫入守衛（SPEC-mobile-ux-upgrade §15 附錄 C-low T1 deny：OFFLINE_WRITE_DENIED）。
// 離線時對 API 的寫入（POST/PUT/PATCH/DELETE）一律「不送出、直接拒絕」，避免掉單與假成功。
// 全域包裝 fetch，不動既有 ~50 個 api 模組（最小編碼）。讀取(GET)與線上寫入照常。
import { API_BASE } from '../config';

export const OFFLINE_WRITE_DENIED = 'OFFLINE_WRITE_DENIED';

export class OfflineWriteError extends Error {
  readonly code = OFFLINE_WRITE_DENIED;
  constructor(message = '離線狀態下不送出寫入請求（OFFLINE_WRITE_DENIED）') {
    super(message);
    this.name = 'OfflineWriteError';
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (input instanceof Request) return input.url;
  return String(input);
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (input instanceof Request && input.method) return input.method.toUpperCase();
  return 'GET';
}

/** 命中 API（相對 /api 或絕對 …/api…）。 */
function isApiUrl(url: string): boolean {
  return url.startsWith(API_BASE) || url.includes(API_BASE) || url.includes('/api/');
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** 安裝全域守衛；回傳卸載函式（測試用）。重複安裝為 no-op。 */
export function installOfflineWriteGuard(target: { fetch?: typeof fetch } = globalThis as unknown as { fetch?: typeof fetch }): () => void {
  const original = target.fetch;
  if (typeof original !== 'function') return () => undefined;
  if ((original as { __ltcsGuarded?: boolean }).__ltcsGuarded) return () => undefined;

  const guarded = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (WRITE_METHODS.has(methodOf(input, init)) && isApiUrl(urlOf(input)) && isOffline()) {
      return Promise.reject(new OfflineWriteError());
    }
    return (original as typeof fetch).call(this, input as RequestInfo | URL, init);
  } as typeof fetch & { __ltcsGuarded?: boolean };
  guarded.__ltcsGuarded = true;

  target.fetch = guarded;
  return () => {
    target.fetch = original;
  };
}
