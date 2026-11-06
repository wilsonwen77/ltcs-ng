// T2 行動版底部 Tab（4 主要入口＋「更多」抽屜）。桌面隱藏、手機顯示（CSS）。
// iPhone 式收斂：把 18 條頂部導覽在手機上收成 4+更多，其餘下沉到抽屜。
import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Icon, { type IconName } from './Icon';

type Tab = { to: string; end?: boolean; icon: IconName; key: string };

// 4 個高頻主入口（床邊/現場最常用）。
const PRIMARY: Tab[] = [
  { to: '/', end: true, icon: 'home', key: 'app.navHome' },
  { to: '/cases', icon: 'residents', key: 'app.navCases' },
  { to: '/medication', icon: 'medication', key: 'app.navMedication' },
  { to: '/handover-board', icon: 'handover', key: 'app.navHandoverBoard' },
];

// 其餘入口收進「更多」抽屜（與頂欄一致，手機下沉）。
const MORE: Tab[] = [
  { to: '/dashboard', icon: 'chart', key: 'app.navDashboard' },
  { to: '/pharmacy-workbench', icon: 'medication', key: 'app.navPharmacistWorkbench' },
  { to: '/personnel', icon: 'residents', key: 'app.navPersonnel' },
  { to: '/inventory', icon: 'device', key: 'app.navInventory' },
  { to: '/menu', icon: 'nutrition', key: 'app.navMenu' },
  { to: '/org-roles', icon: 'careplan', key: 'app.navOrgRole' },
  { to: '/safety-board', icon: 'safety', key: 'app.navSafetyBoard' },
  { to: '/location-board', icon: 'location', key: 'app.navLocationBoard' },
  { to: '/appointment-board', icon: 'calendar', key: 'app.navAppointmentBoard' },
  { to: '/transport-board', icon: 'calendar', key: 'app.navTransportBoard' },
  { to: '/statistics', icon: 'chart', key: 'app.navStatistics' },
  { to: '/assessment-self-evaluation', icon: 'assess', key: 'app.navSelfEvaluation' },
  { to: '/charge-reference', icon: 'charge', key: 'app.navChargeReference' },
  { to: '/charge-estimate', icon: 'charge', key: 'app.navChargeEstimate' },
];

export default function BottomNav() {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <>
      {moreOpen && (
        <div className="bottomnav-sheet" role="dialog" aria-label="更多功能" onClick={() => setMoreOpen(false)}>
          <div className="bottomnav-sheet-panel" onClick={(e) => e.stopPropagation()}>
            <div className="bottomnav-sheet-grid">
              {MORE.map((m) => (
                <NavLink
                  key={m.to}
                  to={m.to}
                  className="bottomnav-sheet-item"
                  onClick={() => setMoreOpen(false)}
                >
                  <Icon name={m.icon} />
                  <span>{t(m.key as never)}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}
      <nav className="bottomnav" aria-label={t('app.navMain')}>
        {PRIMARY.map((p) => (
          <NavLink key={p.to} to={p.to} end={p.end} className="bottomnav-item">
            <Icon name={p.icon} />
            <span>{t(p.key as never)}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`bottomnav-item${moreOpen ? ' active' : ''}`}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <Icon name="dot" />
          <span>更多</span>
        </button>
      </nav>
    </>
  );
}
