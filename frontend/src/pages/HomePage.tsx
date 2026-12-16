// 角色化首頁（iPad 優先視覺優化）：上半部「常用功能」卡片＋下半部「今日重點」快速入口。
// 圖標改用專案 SVG 圖標集（取代 emoji）；大觸控卡片、沉穩臨床視覺；文案走 i18n。
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { useApp } from '../state/AppState';
import { SUBSYSTEMS } from '../types';
import Icon, { type IconName } from '../components/Icon';

interface Tile {
  titleKey: ParseKeys;
  descKey: ParseKeys;
  to?: string;
  icon: IconName;
  soon?: boolean;
  primary?: boolean;
}

const TILES_BY_ROLE: Record<string, Tile[]> = {
  caregiver: [
    { titleKey: 'home.tiles.intake.title', descKey: 'home.tiles.intake.desc', to: '/intake', icon: 'assess', primary: true },
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descCaregiver', to: '/cases', icon: 'residents' },
    { titleKey: 'home.tiles.bedside.title', descKey: 'home.tiles.bedside.desc', icon: 'vitals', soon: true },
    { titleKey: 'home.tiles.emar.title', descKey: 'home.tiles.emar.desc', icon: 'medication', soon: true },
  ],
  supervisor: [
    { titleKey: 'home.tiles.intake.title', descKey: 'home.tiles.intake.desc', to: '/intake', icon: 'assess', primary: true },
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descSupervisor', to: '/cases', icon: 'residents' },
    { titleKey: 'home.tiles.staffing.title', descKey: 'home.tiles.staffing.desc', icon: 'chart', soon: true },
    { titleKey: 'home.tiles.alerts.title', descKey: 'home.tiles.alerts.desc', icon: 'alert', soon: true },
  ],
  family: [
    { titleKey: 'home.tiles.familyNews.title', descKey: 'home.tiles.cases.descFamily', to: '/cases', icon: 'health', primary: true },
    { titleKey: 'home.tiles.familyMsg.title', descKey: 'home.tiles.familyMsg.desc', icon: 'handover', soon: true },
  ],
  system: [
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descSystem', to: '/cases', icon: 'residents', primary: true },
    { titleKey: 'home.tiles.tenantAudit.title', descKey: 'home.tiles.tenantAudit.desc', icon: 'safety', soon: true },
  ],
};

// 下半部「今日重點」快速入口（實際路由、非假資料）。
const QUICK_ACTIONS: { to: string; icon: IconName; labelKey: ParseKeys }[] = [
  { to: '/cases', icon: 'residents', labelKey: 'app.navCases' },
  { to: '/intake', icon: 'assess', labelKey: 'home.tiles.intake.title' },
  { to: '/handover-board', icon: 'handover', labelKey: 'app.navHandoverBoard' },
  { to: '/dashboard', icon: 'chart', labelKey: 'app.navDashboard' },
];

export default function HomePage() {
  const { role, subsystem } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const subDef = SUBSYSTEMS.find((s) => s.key === subsystem);
  const tiles = TILES_BY_ROLE[role] ?? TILES_BY_ROLE.caregiver;

  return (
    <div className="home">
      <section className="home-hero">
        <p className="eyebrow">
          {subDef?.icon} {t(`subsystems.${subsystem}`)}
        </p>
        <h1>{t('home.greeting', { role: t(`roles.${role}`) })}</h1>
        <p className="home-tagline">{t(`roleHome.${role}`)}</p>
      </section>

      {/* 上半部：常用功能（工作項） */}
      <section className="home-section" aria-labelledby="home-work">
        <h2 id="home-work" className="home-section-title">{t('home.sectionWork')}</h2>
        <div className="tile-grid">
          {tiles.map((tile) => {
            const title = t(tile.titleKey);
            return (
              <button
                key={tile.titleKey + tile.descKey}
                className={`tile${tile.primary ? ' tile-primary' : ''}${tile.soon ? ' tile-soon' : ''}`}
                onClick={() => tile.to && navigate(tile.to)}
                disabled={!tile.to}
                aria-label={tile.soon ? t('home.tileSoonAria', { title, soon: t('common.soon') }) : title}
              >
                <span className="tile-icon" aria-hidden="true"><Icon name={tile.icon} size={26} /></span>
                <span className="tile-title">{title}</span>
                <span className="tile-desc">{t(tile.descKey)}</span>
                {tile.soon && <span className="tile-tag">{t('common.soon')}</span>}
              </button>
            );
          })}
        </div>
      </section>

      {/* 下半部：今日重點（快速入口） */}
      <section className="home-section" aria-labelledby="home-focus">
        <h2 id="home-focus" className="home-section-title">{t('home.sectionFocus')}</h2>
        <div className="quick-grid">
          {QUICK_ACTIONS.map((q) => (
            <button key={q.to} className="quick-card" onClick={() => navigate(q.to)} aria-label={t(q.labelKey)}>
              <span className="quick-ic" aria-hidden="true"><Icon name={q.icon} size={22} /></span>
              <span className="quick-label">{t(q.labelKey)}</span>
            </button>
          ))}
        </div>
        {/* i18n：已外部化（home.focusNote）。資料層接上後此處改顯示今日待辦/交班提醒。 */}
        <p className="home-focus-note muted">{t('home.focusNote')}</p>
      </section>
    </div>
  );
}
