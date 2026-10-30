// 全域狀態：BFF cookie session（後端脈絡）+ UI 角色 + 目前子系統。
// 🔴 storage:A：session 由後端 httpOnly cookie 掌握；啟動時 probeSession 復水，前端不儲存任何憑證。
//   role 為 UI-only（非授權），影響首頁角色化入口。
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { Role, Subsystem } from '../types';
import { createSession, devToken, logout as doLogout, probeSession } from '../auth/auth';
import type { DevTokenIntent, SessionContext } from '../auth/auth';

interface AppCtx {
  session: SessionContext | null;
  loading: boolean; // 初次復水中：避免未確認登入態前閃退登入頁
  role: Role; // UI-only
  subsystem: Subsystem;
  setSubsystem: (s: Subsystem) => void;
  login: (intent: DevTokenIntent, role: Role) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AppCtx | null>(null);

/** 後端 displayRole（UI-only）→ 前端角色化入口 Role。非授權用途。 */
function mapDisplayRole(displayRole: string | null): Role | null {
  switch (displayRole) {
    case 'system':
      return 'system';
    case 'patient':
      return 'family';
    case 'staff':
      return 'caregiver';
    default:
      return null;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<Role>('caregiver');
  const [subsystem, setSubsystem] = useState<Subsystem>('homecare');

  const mounted = useRef(true);
  // 序號守衛：只套用「最新」session 操作的 state（防 bootstrap 晚於 login 覆寫）。
  const opSeq = useRef(0);
  // 🔴 互斥鏈（Codex cookie R2 M3）：串行化 login/logout 的後端副作用，
  //   避免舊 login 的「設 cookie」與新 logout 的「清 cookie」交錯導致 UI/伺服器態相反。
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function exclusive(fn: () => Promise<void>): Promise<void> {
    const run = chain.current.then(fn, fn);
    chain.current = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  const finishLoading = useCallback(() => {
    if (mounted.current) setLoading(false);
  }, []);

  // 啟動復水（唯讀 GET，不進互斥鏈以免被掛起的 bootstrap 卡住後續操作）。
  useEffect(() => {
    const my = ++opSeq.current;
    probeSession()
      .then((p) => {
        if (!mounted.current || opSeq.current !== my) return;
        if (p.status === 'authenticated') {
          setSession(p.ctx);
          const r = mapDisplayRole(p.ctx.displayRole);
          if (r) setRole(r);
        } else {
          // unauthenticated / unknown → fail-closed：未確認登入即不顯示受保護內容。
          setSession(null);
        }
      })
      // 🔴 僅「最新」probe 可結束 loading：否則 StrictMode 開發雙掛載時，被 opSeq 丟棄的
      //   舊 probe 其 finally 會提早把 loading 設 false → session 尚未套用即閃回 /login。
      .finally(() => {
        if (opSeq.current === my) finishLoading();
      });
  }, [finishLoading]);

  const login = useCallback(
    (intent: DevTokenIntent, uiRole: Role) =>
      exclusive(async () => {
        const my = ++opSeq.current;
        const token = await devToken(intent); // PROD/失敗拋錯 → 由呼叫端顯示登入失敗
        const ctx = await createSession(token); // 用後即丟 token，不儲存
        if (mounted.current && opSeq.current === my) {
          setSession(ctx);
          setRole(uiRole);
        }
        finishLoading();
      }),
    [finishLoading],
  );

  const logout = useCallback(
    () =>
      exclusive(async () => {
        const my = ++opSeq.current;
        try {
          await doLogout();
        } catch {
          /* 登出請求失敗 → 不假設已登出，改以 probeSession 取真實態 */
        }
        const p = await probeSession();
        if (!mounted.current || opSeq.current !== my) return;
        if (p.status === 'unauthenticated') {
          setSession(null); // 確認已登出
        } else if (p.status === 'authenticated') {
          setSession(p.ctx); // cookie 仍有效：登出未生效，誠實保留
        }
        // unknown → 保留現狀，不假裝已登出（Codex cookie R2 M4）
        finishLoading();
      }),
    [finishLoading],
  );

  // 🔴 到期自動清除（Codex cookie R2 m2 + R3 m1）：session 過期即清除。
  //   setTimeout 上限 ~24.8 天(2^31-1 ms)，超過會溢位→立即觸發，故 clamp 後重排，避免長效 session 被誤清。
  useEffect(() => {
    if (!session) return;
    const MAX_DELAY = 2_147_483_647;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const ms = session.expiresAt * 1000 - Date.now();
      if (ms <= 0) {
        if (mounted.current) setSession(null);
        return;
      }
      timer = setTimeout(() => {
        if (!mounted.current) return;
        if (session.expiresAt * 1000 - Date.now() <= 0) setSession(null);
        else schedule(); // 因 clamp 尚未真正到期 → 重排
      }, Math.min(ms, MAX_DELAY));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [session]);

  const value = useMemo<AppCtx>(
    () => ({ session, loading, role, subsystem, setSubsystem, login, logout }),
    [session, loading, role, subsystem, login, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp 必須在 AppProvider 內使用');
  return ctx;
}
