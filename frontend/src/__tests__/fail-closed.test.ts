// Gate#11 端到端 fail-closed 驗證（cookie 模型；驅動真實模組，非重寫邏輯）。
//
// 守門目標（北極星：床邊不得看到「像真的」假資料 / 前端不得持有憑證）：
//   1. PROD 下授權/網路失敗 → 一律拋錯，禁止自動退回 mock（fail-closed）。
//   2. PROD 忽略 VITE_USE_MOCK → 旁路被擋。
//   3. cookie 模型：前端完全不儲存 token/身分（localStorage/sessionStorage 恆空）；
//      建立 session 失敗不得產生假登入；復水查不到即未登入（fail-closed）。
//
// 作法：stub import.meta.env 後 resetModules + 動態 import，讓 config.ts 以當輪環境重算。
import { afterEach, describe, expect, it, vi } from 'vitest';

type EnvMap = Record<string, string | boolean>;

async function loadModules(env: EnvMap = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  const config = await import('../config');
  const auth = await import('../auth/auth');
  const cases = await import('../api/cases');
  return { config, auth, cases };
}

function stubBackendDown() {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED: 後端未起')));
}
function stubBackend401() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({ authenticated: false }) }),
  );
}
function stubResponse(resp: Partial<Response> & { json?: () => Promise<unknown> }) {
  const fn = vi.fn().mockResolvedValue(resp);
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
});

describe('PROD fail-closed：禁退 mock（Gate#11 核心）', () => {
  it('PROD + 後端連線被拒 → listCases 拋錯，不得回 mock', async () => {
    const { config, cases } = await loadModules({ PROD: true });
    stubBackendDown();
    expect(config.NO_FALLBACK).toBe(true);
    expect(config.FORCE_MOCK).toBe(false);
    await expect(cases.listCases('homecare')).rejects.toThrow();
  });

  it('PROD + 後端 401 → getCase 拋錯，不得回 mock', async () => {
    const { cases } = await loadModules({ PROD: true });
    stubBackend401();
    await expect(cases.getCase('c00578b0-5b37-49a1-b82b-03d807f5b3a9')).rejects.toThrow();
  });

  it('故意違規被擋的反向對照：DEV 下同一失敗會退 mock（lastSource=mock）', async () => {
    const { config, cases } = await loadModules({ PROD: false });
    stubBackendDown();
    expect(config.NO_FALLBACK).toBe(false);
    const rows = await cases.listCases('homecare');
    expect(Array.isArray(rows)).toBe(true);
    expect(cases.lastSource).toBe('mock'); // 驗來源而非筆數，避免未來空 fixture 假紅
  });
});

describe('🔴 整合 task2：getCase 去敏縱深（api 層 opaque 守衛＋encode）', () => {
  it.each(['王大明', 'a/b', 'a?x', 'Alice Wang'])('非 opaque「%s」→ getCase 拋錯且零查詢（api 層防繞過）', async (id) => {
    const { cases } = await loadModules({ PROD: false });
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(cases.getCase(id)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled(); // 守衛在發查詢前擋下，真名不進 URL
  });

  it('live：opaque id → 2 GET(/fhir/Patient 與 /fhir/Observation，encoded+credentials+Accept)、回應解析＋姓名遮罩', async () => {
    const { cases } = await loadModules({ PROD: false });
    const fn = vi.fn().mockImplementation((url: string) => {
      const body = String(url).includes('/fhir/Patient/')
        ? { resourceType: 'Patient', id: 'pat-1', name: [{ text: '王大明' }], gender: 'male', birthDate: '1950-01-01' }
        : { resourceType: 'Bundle', entry: [] };
      return Promise.resolve({ ok: true, status: 200, json: async () => body });
    });
    vi.stubGlobal('fetch', fn);
    const c = await cases.getCase('pat-1');
    expect(fn).toHaveBeenCalledTimes(2);
    const urls = fn.mock.calls.map((a) => String(a[0]));
    expect(urls.some((u) => u.includes('/fhir/Patient/pat-1'))).toBe(true);
    expect(urls.some((u) => u.includes('/fhir/Observation?subject=Patient/pat-1'))).toBe(true);
    for (const call of fn.mock.calls) {
      const opts = call[1] as RequestInit & { headers: Record<string, string> };
      expect(opts.credentials).toBe('include');
      expect(String(opts.headers.Accept)).toContain('fhir+json');
    }
    expect(cases.lastSource).toBe('live');
    expect(c?.displayName).toBe('王○○'); // 去敏：真名遮罩，不渲染原值
  });
});

describe('PROD 忽略 VITE_USE_MOCK（旁路被擋）', () => {
  it('PROD + VITE_USE_MOCK=true → 仍 fail-closed，後端失敗照樣拋錯', async () => {
    const { config, cases } = await loadModules({ PROD: true, VITE_USE_MOCK: 'true' });
    stubBackendDown();
    expect(config.FORCE_MOCK).toBe(false);
    expect(config.NO_FALLBACK).toBe(true);
    await expect(cases.listCases('homecare')).rejects.toThrow();
  });

  it('DEV + VITE_USE_MOCK=true → FORCE_MOCK，供開發/展示（非 PROD）', async () => {
    const { config, cases } = await loadModules({ PROD: false, VITE_USE_MOCK: 'true' });
    expect(config.FORCE_MOCK).toBe(true);
    const rows = await cases.listCases('homecare');
    expect(rows.length).toBeGreaterThan(0);
  });
});

const FUTURE = Math.floor(Date.now() / 1000) + 3600; // 未過期時戳（秒）
const PAST = Math.floor(Date.now() / 1000) - 10;
function validSessionBody(over: Record<string, unknown> = {}) {
  return { authenticated: true, tenant: 'tenant-A', patient: 'pat-1', scope: 'user/*.rs', expiresAt: FUTURE, ...over };
}

describe('cookie 模型：前端零憑證儲存 + 建立/復水 fail-closed（storage:A）', () => {
  it('createSession 成功 → 回脈絡，且前端從未寫入任何 storage（無 token 落地）', async () => {
    const { auth } = await loadModules({ PROD: true });
    const fetchFn = stubResponse({ ok: true, status: 200, json: async () => validSessionBody() });
    // 🔴 Codex R3 m3：直接監看寫入，避免「寫入後刪除」仍讓長度=0 的假綠。
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const ctx = await auth.createSession('smart.jwt.token');
    expect(ctx.tenant).toBe('tenant-A');
    expect(ctx.authenticated).toBe(true);
    expect(setItemSpy).not.toHaveBeenCalled(); // 從未寫入 local/session storage
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    setItemSpy.mockRestore();
    const opts = fetchFn.mock.calls[0]?.[1] as RequestInit;
    expect(opts.credentials).toBe('include');
    expect(opts.method).toBe('POST');
  });

  // 🔴 Codex R3 Major：auth 請求逾時——掛起的 fetch 須在上限內轉為確定失敗，鏈才不會卡死。
  it('createSession：fetch 掛起 → 逾時拋錯', async () => {
    vi.useFakeTimers();
    try {
      const { auth } = await loadModules({ PROD: true });
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); // 永不 resolve
      const p = auth.createSession('t');
      const assertion = expect(p).rejects.toThrow(/timeout/);
      await vi.advanceTimersByTimeAsync(auth.AUTH_TIMEOUT_MS + 10);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('probeSession：fetch 掛起 → 逾時 unknown（非 authenticated）', async () => {
    vi.useFakeTimers();
    try {
      const { auth } = await loadModules({ PROD: true });
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
      const p = auth.probeSession();
      await vi.advanceTimersByTimeAsync(auth.AUTH_TIMEOUT_MS + 10);
      expect((await p).status).toBe('unknown');
    } finally {
      vi.useRealTimers();
    }
  });

  it('createSession 後端 403 → 拋錯，不得假登入', async () => {
    const { auth } = await loadModules({ PROD: true });
    stubResponse({ ok: false, status: 403, statusText: 'Forbidden', json: async () => ({}) });
    await expect(auth.createSession('bad.token')).rejects.toThrow();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('createSession 空白 token → 拋錯（不打後端）', async () => {
    const { auth } = await loadModules({ PROD: true });
    const fetchFn = stubResponse({ ok: true, status: 200, json: async () => validSessionBody() });
    await expect(auth.createSession('   ')).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  // Codex 退修 M2：schema 嚴格——缺 scope/expiresAt、非數、已過期一律 fail-closed。
  it.each([
    ['缺 tenant', { tenant: undefined }],
    ['缺 scope', { scope: undefined }],
    ['scope 空字串', { scope: '' }],
    ['缺 expiresAt', { expiresAt: undefined }],
    ['expiresAt 非數(NaN)', { expiresAt: 'soon' as unknown as number }],
    ['expiresAt 已過期', { expiresAt: PAST }],
    ['authenticated=false', { authenticated: false }],
  ])('createSession 回應 %s → 拋錯（fail-closed）', async (_label, over) => {
    const { auth } = await loadModules({ PROD: true });
    stubResponse({ ok: true, status: 200, json: async () => validSessionBody(over) });
    await expect(auth.createSession('t')).rejects.toThrow();
  });

  it('probeSession：200 有效 → authenticated（含 displayRole）；credentials:include', async () => {
    const { auth } = await loadModules({ PROD: true });
    const fetchFn = stubResponse({
      ok: true,
      status: 200,
      json: async () => validSessionBody({ tenant: 'tenant-B', patient: null, displayRole: 'staff' }),
    });
    const p = await auth.probeSession();
    expect(p.status).toBe('authenticated');
    if (p.status === 'authenticated') {
      expect(p.ctx.tenant).toBe('tenant-B');
      expect(p.ctx.displayRole).toBe('staff');
    }
    const opts = fetchFn.mock.calls[0]?.[1] as RequestInit;
    expect(opts.credentials).toBe('include');
    expect(opts.method).toBe('GET');
  });

  // 三態（Codex cookie R2 M4）：401/過期/無效 → unauthenticated；網路/5xx → unknown；皆非 authenticated。
  it.each([
    ['401 未登入', () => stubBackend401(), 'unauthenticated'],
    ['authenticated=false', () => stubResponse({ ok: true, status: 200, json: async () => ({ authenticated: false }) }), 'unauthenticated'],
    ['已過期 expiresAt', () => stubResponse({ ok: true, status: 200, json: async () => validSessionBody({ expiresAt: PAST }) }), 'unauthenticated'],
    ['缺 scope', () => stubResponse({ ok: true, status: 200, json: async () => validSessionBody({ scope: undefined }) }), 'unauthenticated'],
    ['網路失敗', () => stubBackendDown(), 'unknown'],
    ['500', () => stubResponse({ ok: false, status: 500, statusText: 'err', json: async () => ({}) }), 'unknown'],
  ])('probeSession：%s → %s（fail-closed，非 authenticated）', async (_label, setup, expected) => {
    const { auth } = await loadModules({ PROD: true });
    setup();
    const p = await auth.probeSession();
    expect(p.status).toBe(expected);
    expect(p.status).not.toBe('authenticated');
  });

  it('devToken：PROD 一律拋錯、不打後端（Codex 退修 M1 前端硬擋）', async () => {
    const { auth } = await loadModules({ PROD: true });
    const fetchFn = stubResponse({ ok: true, status: 200, json: async () => ({ token: 't' }) });
    await expect(auth.devToken({ tenant: 'tenant-A' })).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('devToken：DEV 回 {token} → 取得 token（一次性，不儲存）', async () => {
    const { auth } = await loadModules({ PROD: false });
    stubResponse({ ok: true, status: 200, json: async () => ({ token: 'dev.jwt.token' }) });
    const token = await auth.devToken({ tenant: 'tenant-A' });
    expect(token).toBe('dev.jwt.token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('logout：POST /auth/logout 成功 → resolve；credentials:include', async () => {
    const { auth } = await loadModules({ PROD: true });
    const fetchFn = stubResponse({ ok: true, status: 200, json: async () => ({ authenticated: false }) });
    await expect(auth.logout()).resolves.toBeUndefined();
    const [url, opts] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/auth/logout');
    expect(opts.method).toBe('POST');
    expect(opts.credentials).toBe('include');
  });

  it('logout：後端非 2xx → 拋錯（Codex 退修 M4：失敗不得視為完成）', async () => {
    const { auth } = await loadModules({ PROD: true });
    stubResponse({ ok: false, status: 500, statusText: 'err', json: async () => ({}) });
    await expect(auth.logout()).rejects.toThrow();
  });
});
