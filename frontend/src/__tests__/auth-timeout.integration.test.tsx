// 真掛起整合測試（Codex 最終驗證 FAIL#4-1）：用「真實 auth 模組 + 真 pending fetch + 推進到
// AUTH_TIMEOUT」證明——當 login 的 fetch 永不完成時，互斥鏈靠逾時恢復、後續 logout 仍能執行。
// 鎖死保證：若移除 auth.ts 的 fetchWithTimeout（掛起永不 reject），login 永不 settle →
//           鏈中的 logout 永不執行 → 本測試會逾時變紅。
// 注意：本檔「不 mock」../auth/auth，走真實邏輯。
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import { AppProvider, useApp } from '../state/AppState';
import { AUTH_TIMEOUT_MS } from '../auth/auth';

const wrapper = ({ children }: { children: ReactNode }) => <AppProvider>{children}</AppProvider>;

function jsonResp(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => body,
  } as unknown as Response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('互斥鏈靠 auth 逾時恢復（真實 auth，Codex 最終驗證）', () => {
  it('login 的 session POST 永不完成 → 逾時後 logout 仍執行並登出', async () => {
    vi.useFakeTimers();
    // 依 URL/method 路由：GET session(probe)→401；dev-token→{token}；POST session(createSession)→掛起；logout→ok
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, opts?: RequestInit) => {
        const u = String(url);
        const method = (opts?.method ?? 'GET').toUpperCase();
        if (u.endsWith('/auth/session') && method === 'GET') return Promise.resolve(jsonResp(401, { authenticated: false }));
        if (u.endsWith('/auth/dev-token')) return Promise.resolve(jsonResp(200, { token: 'dev.tok' }));
        if (u.endsWith('/auth/session') && method === 'POST') return new Promise<Response>(() => {}); // 永不完成
        if (u.endsWith('/auth/logout')) return Promise.resolve(jsonResp(200, { authenticated: false }));
        return Promise.reject(new Error(`unexpected ${method} ${u}`));
      }),
    );

    const { result } = renderHook(() => useApp(), { wrapper });
    // 啟動復水（GET 401 → unauth），flush 後 loading 結束（不用 waitFor：fake timers 下會卡死）。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.loading).toBe(false);

    let logoutDone = false;
    await act(async () => {
      const pLogin = result.current.login({ tenant: 'tenant-A' }, 'caregiver').catch(() => {});
      const pLogout = result.current.logout().then(() => {
        logoutDone = true;
      });
      // 推進跨過 AUTH_TIMEOUT：login 的 createSession 掛起 fetch 逾時 reject → 鏈恢復 → logout 執行。
      await vi.advanceTimersByTimeAsync(AUTH_TIMEOUT_MS + 100);
      await vi.advanceTimersByTimeAsync(0); // 再 flush logout 的 fetch/probe microtasks
      await Promise.all([pLogin, pLogout]);
    });

    expect(logoutDone).toBe(true); // 鏈未被掛起的 login 永久卡死
    expect(result.current.session).toBeNull(); // logout 的 probe(401) → 確認登出
  });
});
