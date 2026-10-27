// 登入頁：BFF httpOnly cookie 模式。
// 🔴 storage:A：前端不持有 token。PoC（DEV）走 POST /auth/dev-token 取一次性 token →
//   POST /auth/session 換 cookie → 丟棄 token（皆在 AppState.login 內）。
//   PROD：dev-token 不可用（前端硬擋 + 後端 404），SMART App Launch 未實作 → 登入 fail-closed（不假登入）。
// role 為 UI-only（非授權），僅決定首頁角色化入口。
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';
import { ROLES } from '../types';
import type { Role } from '../types';

const IS_PROD = !!import.meta.env.PROD;

/** DEV token only；正式環境不使用此映射，授權來源仍是 Keycloak。 */
export function devScopeForRole(role: Role): string {
  return role === 'caregiver' || role === 'supervisor'
    ? 'user/*.rs user/MedicationStatement.c'
    : 'user/*.rs';
}

export default function LoginPage() {
  const { login } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [role, setRole] = useState<Role>('caregiver');
  const [tenant, setTenant] = useState('tenant-A');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    // fail-closed：正式環境尚未接 SMART App Launch，前端不產生任何登入路徑。
    if (IS_PROD) {
      setErr(t('login.errProd'));
      return;
    }
    setBusy(true);
    try {
      // DEV-only 最小增量：既有 user/*.rs 已含 read/search；只有照護者／督導再加
      // MedicationStatement.create。正式授權仍由 Keycloak role/scope provisioning 決定，UI role 不是證據。
      const scope = devScopeForRole(role);
      await login({ tenant, scope }, role); // DEV：dev-token → session cookie
      navigate('/');
    } catch (e2) {
      setErr((e2 as Error).message || t('login.errGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={onSubmit} aria-label={t('login.formAria')}>
        <div className="login-brand">
          <span className="brand-mark" aria-hidden="true">＋</span>
          <h1>{t('login.title')}</h1>
        </div>
        <p className="login-sub">{t('login.sub')}</p>

        <label className="field">
          <span>{t('login.tenant')}</span>
          <select value={tenant} onChange={(e) => setTenant(e.target.value)}>
            <option value="tenant-A">{t('login.tenantA')}</option>
            <option value="tenant-B">{t('login.tenantB')}</option>
          </select>
        </label>

        <label className="field">
          <span>{t('login.roleLabel')}</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r.key} value={r.key}>
                {t(`roles.${r.key}`)}
              </option>
            ))}
          </select>
        </label>

        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}

        <button className="btn-primary btn-lg" type="submit" disabled={busy}>
          {busy ? t('common.loggingIn') : t('common.login')}
        </button>
        <p className="login-note">{t('login.note')}</p>
      </form>
    </div>
  );
}
