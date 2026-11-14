// App 殼：頂部導覽 + 子系統切換 + 角色標示 + 語言切換。行動優先、大觸控目標。
// iPad/桌面頂欄收斂：高頻主要項平鋪 + 「更多」分組選單（18 條一條不刪，只按次序分主次）。
import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { useApp } from '../state/AppState';
import { SUBSYSTEMS } from '../types';
import type { Subsystem } from '../types';
import Icon, { type IconName } from './Icon';
import LanguageSwitcher from './LanguageSwitcher';
import BottomNav from './BottomNav';
import IncidentFab from './IncidentFab';

type NavItem = { to: string; end?: boolean; icon: IconName; key: ParseKeys };
type NavGroup = { titleKey: ParseKeys; items: NavItem[] };

// 高頻主要項（按床邊/現場每日使用頻率排序），平鋪在頂欄。
const PRIMARY_NAV: NavItem[] = [
  { to: '/', end: true, icon: 'home', key: 'app.navHome' },
  { to: '/cases', icon: 'residents', key: 'app.navCases' },
  { to: '/medication', icon: 'medication', key: 'app.navMedication' },
  { to: '/handover-board', icon: 'handover', key: 'app.navHandoverBoard' },
  { to: '/dashboard', icon: 'chart', key: 'app.navDashboard' },
];

// 其餘功能分 4 群收進「更多」選單（一條不刪，依性質歸類）。
const MORE_GROUPS: NavGroup[] = [
  {
    titleKey: 'app.navGroupPharmacy',
    items: [{ to: '/pharmacy-workbench', icon: 'medication', key: 'app.navPharmacistWorkbench' }],
  },
  {
    titleKey: 'app.navGroupBoards',
    items: [
      { to: '/incident-board', icon: 'safety', key: 'app.navIncidentBoard' },
      { to: '/safety-board', icon: 'safety', key: 'app.navSafetyBoard' },
      { to: '/location-board', icon: 'location', key: 'app.navLocationBoard' },
      { to: '/appointment-board', icon: 'calendar', key: 'app.navAppointmentBoard' },
      { to: '/transport-board', icon: 'calendar', key: 'app.navTransportBoard' },
    ],
  },
  {
    titleKey: 'app.navGroupManage',
    items: [
      { to: '/personnel', icon: 'residents', key: 'app.navPersonnel' },
      { to: '/inventory', icon: 'device', key: 'app.navInventory' },
      { to: '/menu', icon: 'nutrition', key: 'app.navMenu' },
      { to: '/org-roles', icon: 'careplan', key: 'app.navOrgRole' },
      { to: '/statistics', icon: 'chart', key: 'app.navStatistics' },
    ],
  },
  {
    titleKey: 'app.navGroupBilling',
    items: [
      { to: '/assessment-self-evaluation', icon: 'assess', key: 'app.navSelfEvaluation' },
      { to: '/charge-reference', icon: 'charge', key: 'app.navChargeReference' },
      { to: '/charge-estimate', icon: 'charge', key: 'app.navChargeEstimate' },
    ],
  },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const { session, role, subsystem, setSubsystem, logout } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const roleLabel = role ? t(`roles.${role}`) : t('common.guest');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  // 點外部或按 Esc 關閉「更多」選單。
  useEffect(() => {
    if (!moreOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  return (
    <div className="shell">
      <header className="topnav" role="banner">
        <div className="topnav-row">
          <button className="brand" onClick={() => navigate('/')} aria-label={t('app.brandHomeAria')}>
            <span className="brand-mark" aria-hidden="true">＋</span>
            <span className="brand-text">{t('app.brand')}</span>
          </button>
          <nav className="topnav-links" aria-label={t('app.navMain')}>
            {PRIMARY_NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="navlink">
                {t(item.key)}
              </NavLink>
            ))}
            <div className="topnav-more" ref={moreRef}>
              <button
                type="button"
                className={`navlink navlink-more${moreOpen ? ' active' : ''}`}
                aria-haspopup="true"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((v) => !v)}
              >
                {t('app.navMore')}
                <span className="navlink-more-caret" aria-hidden="true">▾</span>
              </button>
              {moreOpen && (
                <div className="topnav-more-panel" role="menu" aria-label={t('app.navMore')}>
                  {MORE_GROUPS.map((group) => (
                    <div key={group.titleKey} className="topnav-more-group">
                      <p className="topnav-more-group-title">{t(group.titleKey)}</p>
                      {group.items.map((item) => (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          role="menuitem"
                          className="topnav-more-item"
                          onClick={() => setMoreOpen(false)}
                        >
                          <span className="topnav-more-ic" aria-hidden="true"><Icon name={item.icon} size={18} /></span>
                          <span>{t(item.key)}</span>
                        </NavLink>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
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
      <IncidentFab />
      <BottomNav />
    </div>
  );
}
