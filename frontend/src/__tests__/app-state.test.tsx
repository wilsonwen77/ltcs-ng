// AppState / RequireAuth 行為測試（Codex cookie 複審：登入模型元件級覆蓋）。
// 覆蓋：啟動復水三態、dev-token→session 登入、復水競態守衛(M3-state)、login/logout 串行化(M3-副作用)、
//       登出以 probeSession 取真實態含雙重失敗(M4)、loading-after-login(m1)、到期自動清除(m2)、
//       RequireAuth loading/未登入導向。mock auth 模組以精準控制回應與順序。
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../auth/auth', () => ({
  probeSession: vi.fn(),
  createSession: vi.fn(),
  devToken: vi.fn(),
  logout: vi.fn(),
}));

import { AppProvider, useApp } from '../state/AppState';
import App from '../App';
import * as auth from '../auth/auth';

const mocked = auth as unknown as {
  probeSession: ReturnType<typeof vi.fn>;
  createSession: ReturnType<typeof vi.fn>;
  devToken: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
};

function ctx(over: Record<string, unknown> = {}) {
  return {
    authenticated: true,
    tenant: 'tenant-A',
    patient: null,
    scope: 'user/*.rs',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    displayRole: null,
    ...over,
  };
}
const authed = (over = {}) => ({ status: 'authenticated', ctx: ctx(over) }) as const;
const unauth = () => ({ status: 'unauthenticated' }) as const;
const unknown = () => ({ status: 'unknown' }) as const;

const wrapper = ({ children }: { children: ReactNode }) => <AppProvider>{children}</AppProvider>;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AppState 啟動復水（三態）', () => {
  it('authenticated → 設 session、loading 結束、displayRole 映射 role', async () => {
    mocked.probeSession.mockResolvedValue({ status: 'authenticated', ctx: ctx({ displayRole: 'system' }) });
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session?.tenant).toBe('tenant-A');
    expect(result.current.role).toBe('system');
  });

  it.each([
    ['unauthenticated', unauth],
    ['unknown（fail-closed 不放行）', unknown],
  ])('%s → session null、loading 結束', async (_l, probe) => {
    mocked.probeSession.mockResolvedValue(probe());
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session).toBeNull();
  });
});

describe('AppState login（dev-token→session）', () => {
  it('login → devToken 取 token、createSession 換 cookie、session 設定、role=UI 選擇', async () => {
    mocked.probeSession.mockResolvedValue(unauth());
    mocked.devToken.mockResolvedValue('dev.tok');
    mocked.createSession.mockResolvedValue(ctx({ tenant: 'tenant-B' }));
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.login({ tenant: 'tenant-B' }, 'supervisor');
    });
    expect(mocked.devToken).toHaveBeenCalledWith({ tenant: 'tenant-B' });
    expect(result.current.session?.tenant).toBe('tenant-B');
    expect(result.current.role).toBe('supervisor');
  });
});

describe('AppState 競態與串行化（Codex M3）', () => {
  it('啟動復水回應晚於成功登入 → 不覆寫新 session（opSeq 守衛）', async () => {
    let resolveBootstrap!: (v: unknown) => void;
    mocked.probeSession.mockReturnValueOnce(new Promise((r) => (resolveBootstrap = r)));
    mocked.devToken.mockResolvedValue('t');
    mocked.createSession.mockResolvedValue(ctx({ tenant: 'tenant-NEW' }));
    const { result } = renderHook(() => useApp(), { wrapper });
    await act(async () => {
      await result.current.login({ tenant: 'tenant-NEW' }, 'caregiver');
    });
    expect(result.current.session?.tenant).toBe('tenant-NEW');
    await act(async () => {
      resolveBootstrap(unauth());
    });
    expect(result.current.session?.tenant).toBe('tenant-NEW');
  });

  it('login 與 logout 串行化：logout 的清 cookie 不與 login 的設 cookie 交錯', async () => {
    const order: string[] = [];
    mocked.probeSession.mockResolvedValue(unauth()); // bootstrap + logout probe
    mocked.devToken.mockResolvedValue('t');
    mocked.createSession.mockImplementation(async () => {
      order.push('createSession');
      return ctx({ tenant: 'tenant-NEW' });
    });
    mocked.logout.mockImplementation(async () => {
      order.push('logout');
    });
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      const p1 = result.current.login({ tenant: 'tenant-NEW' }, 'caregiver');
      const p2 = result.current.logout();
      await Promise.all([p1, p2]);
    });
    // 串行：login 的 createSession 必在 logout 之前完成；最終態＝登出（probe unauth）。
    expect(order).toEqual(['createSession', 'logout']);
    expect(result.current.session).toBeNull();
  });

  it('前一操作失敗（模擬逾時）後，互斥鏈恢復、logout 仍執行（Codex R3 Major）', async () => {
    mocked.probeSession.mockResolvedValue(unauth());
    mocked.devToken.mockResolvedValue('t');
    mocked.createSession.mockRejectedValue(new Error('timeout')); // login 失敗
    mocked.logout.mockResolvedValue(undefined);
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      const p1 = result.current.login({ tenant: 't' }, 'caregiver').catch(() => {});
      const p2 = result.current.logout();
      await Promise.all([p1, p2]);
    });
    expect(mocked.logout).toHaveBeenCalled(); // 鏈未被前一失敗卡死
    expect(result.current.session).toBeNull();
  });

  it('logout→login 串行：最終為已登入（最後操作生效）', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed()); // bootstrap 已登入
    mocked.logout.mockResolvedValue(undefined);
    mocked.probeSession.mockResolvedValueOnce(unauth()); // logout probe
    mocked.devToken.mockResolvedValue('t');
    mocked.createSession.mockResolvedValue(ctx({ tenant: 'tenant-Z' }));
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      const a = result.current.logout();
      const b = result.current.login({ tenant: 'tenant-Z' }, 'caregiver');
      await Promise.all([a, b]);
    });
    expect(result.current.session?.tenant).toBe('tenant-Z');
  });
});

describe('AppState logout（Codex M4：以 probeSession 取真實態）', () => {
  it('logout 成功 + probe 確認未登入 → session null', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed()); // bootstrap 已登入
    mocked.logout.mockResolvedValue(undefined);
    mocked.probeSession.mockResolvedValueOnce(unauth()); // logout 後 → 確認登出
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.session).toBeNull();
  });

  it('logout 失敗 + probe 仍 authenticated（cookie 有效）→ session 維持', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed());
    mocked.logout.mockRejectedValue(new Error('500'));
    mocked.probeSession.mockResolvedValueOnce(authed());
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.session).not.toBeNull();
  });

  it('logout 失敗 + probe 也 unknown（雙重失敗）→ 不假裝登出，session 維持', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed());
    mocked.logout.mockRejectedValue(new Error('network'));
    mocked.probeSession.mockResolvedValueOnce(unknown());
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.session).not.toBeNull(); // 狀態未知 → 保留（Codex M4）
  });

  // 補完 2×3 組合（Codex R3 m2）：logout POST 成功但 probe 非 unauthenticated → 不得誤清。
  it('logout POST 成功但 probe 仍 authenticated（cookie 未清）→ 保留', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed());
    mocked.logout.mockResolvedValue(undefined);
    mocked.probeSession.mockResolvedValueOnce(authed());
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.session).not.toBeNull();
  });

  it('logout POST 成功但 probe unknown → 保留現狀（不假裝登出）', async () => {
    mocked.probeSession.mockResolvedValueOnce(authed());
    mocked.logout.mockResolvedValue(undefined);
    mocked.probeSession.mockResolvedValueOnce(unknown());
    const { result } = renderHook(() => useApp(), { wrapper });
    await waitFor(() => expect(result.current.session).not.toBeNull());
    await act(async () => {
      await result.current.logout();
    });
    expect(result.current.session).not.toBeNull();
  });
});

describe('AppState loading / 到期（Codex m1 / m2）', () => {
  it('bootstrap 永不完成但 login 成功 → loading 仍關閉、顯示 session（m1）', async () => {
    mocked.probeSession.mockReturnValue(new Promise(() => {})); // bootstrap 永不 resolve
    mocked.devToken.mockResolvedValue('t');
    mocked.createSession.mockResolvedValue(ctx({ tenant: 'tenant-X' }));
    const { result } = renderHook(() => useApp(), { wrapper });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await result.current.login({ tenant: 'tenant-X' }, 'caregiver');
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.session?.tenant).toBe('tenant-X');
  });

  it('長效 session（>24.8 天）不因 setTimeout 溢位被誤清，且跨 clamp 邊界重排（Codex R3 m1）', async () => {
    vi.useFakeTimers();
    try {
      const MAX_DELAY = 2_147_483_647; // 2^31-1 ms ≈ 24.86 天
      const exp = Math.floor(Date.now() / 1000) + 30 * 86400; // 30 天後（> clamp 邊界）
      mocked.probeSession.mockResolvedValue({ status: 'authenticated', ctx: ctx({ expiresAt: exp }) });
      const { result } = renderHook(() => useApp(), { wrapper });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      // 若無 clamp，30 天 ms 溢位→setTimeout 視為 1ms→此刻早已被誤清。
      expect(result.current.session).not.toBeNull();
      // 跨過 clamp 邊界（第一段 clamp timer 觸發）→ 應重排、仍未到真正到期 → 不清除。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAX_DELAY + 1000);
      });
      expect(result.current.session).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('session 到期 → 自動清除（m2）', async () => {
    vi.useFakeTimers();
    try {
      const exp = Math.floor(Date.now() / 1000) + 2; // 2 秒後過期
      mocked.probeSession.mockResolvedValue({ status: 'authenticated', ctx: ctx({ expiresAt: exp }) });
      const { result } = renderHook(() => useApp(), { wrapper });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0); // flush bootstrap
      });
      expect(result.current.session).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500); // 跨過到期
      });
      expect(result.current.session).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('RequireAuth 導向（fail-closed）', () => {
  it('復水中 → 顯示載入中，不閃退登入頁', async () => {
    mocked.probeSession.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppProvider>
          <App />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('載入中…')).toBeTruthy();
  });

  it('復水未登入 → 導向登入頁（不顯示受保護內容）', async () => {
    mocked.probeSession.mockResolvedValue(unauth());
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppProvider>
          <App />
        </AppProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText(/P0 技術驗證/)).toBeTruthy());
  });

  it('復水已登入 → 顯示受保護首頁', async () => {
    mocked.probeSession.mockResolvedValue({ status: 'authenticated', ctx: ctx({ displayRole: 'staff' }) });
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppProvider>
          <App />
        </AppProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText(/您好/)).toBeTruthy());
  });
});
