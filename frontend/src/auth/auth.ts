// BFF httpOnly cookie 登入（Wilson 拍板 storage:A）。
// 🔴 Gate#11 fail-closed：前端**完全不持有/儲存 token**；PoC 以 dev-token 端點（dev-only）取得
//   一次性 token → POST /auth/session 換 httpOnly cookie → 丟棄 token；之後靠 cookie（credentials:'include'）。
// 契約來源：backend session.controller.ts / smart-auth.guard.ts（Lane-B 2026-10-23 確認）。
import { API_BASE } from '../config';

/** 後端 session 脈絡（最小、無 token）。displayRole 為後端給的 UI-only 提示（後端永不採信授權）。 */
export interface SessionContext {
  authenticated: true;
  tenant: string;
  patient: string | null;
  scope: string;
  expiresAt: number; // epoch 秒
  displayRole: string | null;
}

// 🔴 三態（Codex cookie R2 M4）：區分「確認未登入」與「狀態未知」，避免把網路/5xx/解析失敗
//   當成「已登出」而誤清 session（cookie 可能仍有效）。
export type SessionProbe =
  | { status: 'authenticated'; ctx: SessionContext }
  | { status: 'unauthenticated' } // 後端明確 401，或回有效但已過期/無效 → 視為未登入
  | { status: 'unknown' }; // 網路/5xx/解析錯誤 → 無法判定

const EP = {
  session: `${API_BASE}/auth/session`,
  logout: `${API_BASE}/auth/logout`,
  devToken: `${API_BASE}/auth/dev-token`,
};

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}
function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

// 🔴 逾時界線（Codex cookie R3 Major）：每個 auth 請求都有上限，避免「永不完成的 fetch」
//   卡死 AppState 的操作互斥鏈（掛起的 login 會讓後續 logout 永遠排隊、清 cookie 無法執行）。
//   逾時即 abort 並 reject——使掛起在上限內轉為確定失敗，鏈得以繼續。
export const AUTH_TIMEOUT_MS = 10000;

function fetchWithTimeout(url: string, opts: RequestInit, ms: number = AUTH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  return new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`auth fetch timeout ${ms}ms`));
    }, ms);
    fetch(url, { ...opts, signal: controller.signal })
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

/** 嚴格把後端回應轉 SessionContext（Codex 退修 M2）：
 *  authenticated/tenant/scope 必備、expiresAt 須為「未過期」的有限時戳；任一不符 → null。 */
function toContext(data: unknown): SessionContext | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.authenticated !== true) return null;
  if (!isNonEmptyString(d.tenant)) return null;
  if (!isNonEmptyString(d.scope)) return null;
  const exp = typeof d.expiresAt === 'number' && Number.isFinite(d.expiresAt) ? d.expiresAt : NaN;
  if (!Number.isFinite(exp) || exp <= nowSec()) return null;
  return {
    authenticated: true,
    tenant: d.tenant,
    patient: isNonEmptyString(d.patient) ? d.patient : null,
    scope: d.scope,
    expiresAt: exp,
    displayRole: isNonEmptyString(d.displayRole) ? d.displayRole : null,
  };
}

/** 復水/查詢登入態（三態）。401 或有效但過期 → unauthenticated；網路/5xx/解析錯 → unknown。 */
export async function probeSession(): Promise<SessionProbe> {
  let res: Response;
  try {
    res = await fetchWithTimeout(EP.session, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
  } catch {
    return { status: 'unknown' }; // 網路錯誤/逾時：無法判定
  }
  if (res.status === 401) return { status: 'unauthenticated' };
  if (!res.ok) return { status: 'unknown' }; // 5xx 等：無法判定
  try {
    const ctx = toContext(await res.json());
    return ctx ? { status: 'authenticated', ctx } : { status: 'unauthenticated' };
  } catch {
    return { status: 'unknown' }; // 解析錯誤：無法判定
  }
}

/** 建立 session：把 token 一次性交後端換 httpOnly cookie；回最小脈絡（無 token）。
 *  失敗/回應無效/已過期 一律拋錯——不產生假登入（fail-closed）。 */
export async function createSession(token: string): Promise<SessionContext> {
  if (!isNonEmptyString(token)) throw new Error('createSession: 需要有效 token');
  const res = await fetchWithTimeout(EP.session, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) throw new Error(`auth/session ${res.status}`);
  const ctx = toContext(await res.json());
  if (!ctx) throw new Error('auth/session: 回應無效或已過期');
  return ctx;
}

/** DEV-only 取 PoC token（Codex 退修 M1）：前端硬擋 PROD；後端亦一律 404。token 僅一次性用後即丟。 */
export interface DevTokenIntent {
  tenant?: string;
  scope?: string;
  patient?: string | null;
  role?: string;
}
export async function devToken(intent: DevTokenIntent): Promise<string> {
  if (import.meta.env.PROD) throw new Error('dev-token 僅限開發環境，不可用於正式建置');
  const res = await fetchWithTimeout(EP.devToken, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(intent),
  });
  if (!res.ok) throw new Error(`auth/dev-token ${res.status}`);
  const data = (await res.json()) as { token?: unknown };
  if (!isNonEmptyString(data.token)) throw new Error('auth/dev-token: 回應缺 token');
  return data.token;
}

/** 登出：請後端清 cookie。失敗（網路/非 2xx）拋錯——由呼叫端以 probeSession 取真實態（Codex 退修 M4）。 */
export async function logout(): Promise<void> {
  const res = await fetchWithTimeout(EP.logout, { method: 'POST', credentials: 'include' });
  if (!res.ok) throw new Error(`auth/logout ${res.status}`);
}
