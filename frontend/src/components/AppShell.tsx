// App 殼：頂部導覽 + 子系統切換 + 角色標示 + 語言切換。行動優先、大觸控目標。
import { NavLink, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';
import { SUBSYSTEMS } from '../types';
import type { Subsystem } from '../types';
import LanguageSwitcher from './LanguageSwitcher';
import BottomNav from './BottomNav';

export default function AppShell({ children }: { children: ReactNode }) {
  const { session, role, subsystem, setSubsystem, logout } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const roleLabel = role ? t(`roles.${role}`) : t('common.guest');

  return (
    <div className="shell">
      <header className="topnav" role="banner">
        <div className="topnav-row">
          <button className="brand" onClick={() => navigate('/')} aria-label={t('app.brandHomeAria')}>
            <span className="brand-mark" aria-hidden="true">＋</span>
            <span className="brand-text">{t('app.brand')}</span>
          </button>
          <nav className="topnav-links" aria-label={t('app.navMain')}>
            <NavLink to="/" end className="navlink">
              {t('app.navHome')}
            </NavLink>
            <NavLink to="/dashboard" className="navlink">
              {t('app.navDashboard')}
            </NavLink>
            <NavLink to="/cases" className="navlink">
              {t('app.navCases')}
            </NavLink>
            <NavLink to="/medication" className="navlink">
              {t('app.navMedication')}
            </NavLink>
            <NavLink to="/pharmacy-workbench" className="navlink">
              {t('app.navPharmacistWorkbench')}
            </NavLink>
            <NavLink to="/personnel" className="navlink">
              {t('app.navPersonnel')}
            </NavLink>
            <NavLink to="/inventory" className="navlink">
              {t('app.navInventory')}
            </NavLink>
            <NavLink to="/menu" className="navlink">
              {t('app.navMenu')}
            </NavLink>
            <NavLink to="/org-roles" className="navlink">
              {t('app.navOrgRole')}
            </NavLink>
            <NavLink to="/handover-board" className="navlink">
              {t('app.navHandoverBoard')}
            </NavLink>
            <NavLink to="/safety-board" className="navlink">
              {t('app.navSafetyBoard')}
            </NavLink>
            <NavLink to="/location-board" className="navlink">
              {t('app.navLocationBoard')}
            </NavLink>
            <NavLink to="/appointment-board" className="navlink">
              {t('app.navAppointmentBoard')}
            </NavLink>
            <NavLink to="/transport-board" className="navlink">
              {t('app.navTransportBoard')}
            </NavLink>
            <NavLink to="/statistics" className="navlink">
              {t('app.navStatistics')}
            </NavLink>
            <NavLink to="/assessment-self-evaluation" className="navlink">
              {t('app.navSelfEvaluation')}
            </NavLink>
            <NavLink to="/charge-reference" className="navlink">
              {t('app.navChargeReference')}
            </NavLink>
            <NavLink to="/charge-estimate" className="navlink">
              {t('app.navChargeEstimate')}
            </NavLink>
          </nav>
          <div className="topnav-user">
            <LanguageSwitcher />
            <span className="role-badge" title={t('app.roleBadgeTitle')}>
              {roleLabel}
            </span>
            {session?.tenant && <span className="tenant-badge">{session.tenant}</span>}
            <button className="btn-text" onClick={() => void logout()} aria-label={t('common.logout')}>
              {t('common.logout')}
            </button>
          </div>
        </div>
        <div className="subsystem-switch" role="tablist" aria-label={t('app.subsystemSwitchAria')}>
          {SUBSYSTEMS.map((s) => (
            <button
              key={s.key}
              role="tab"
              aria-selected={subsystem === s.key}
              className={`subsystem-tab${subsystem === s.key ? ' active' : ''}`}
              onClick={() => setSubsystem(s.key as Subsystem)}
            >
              <span aria-hidden="true">{s.icon}</span> {t(`subsystems.${s.key}Short`)}
            </button>
          ))}
        </div>
      </header>
      <main className="content" role="main">
        {children}
      </main>
      <BottomNav />
    </div>
  );
}
