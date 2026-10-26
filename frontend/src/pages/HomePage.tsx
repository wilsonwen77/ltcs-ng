// 角色化首頁：依角色給不同入口（床邊省力/角色化北極星）。文案走 i18n（key 參照）。
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { useApp } from '../state/AppState';
import { SUBSYSTEMS } from '../types';

interface Tile {
  titleKey: ParseKeys;
  descKey: ParseKeys;
  to?: string;
  icon: string;
  soon?: boolean;
}

const TILES_BY_ROLE: Record<string, Tile[]> = {
  caregiver: [
    { titleKey: 'home.tiles.intake.title', descKey: 'home.tiles.intake.desc', to: '/intake', icon: '➕' },
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descCaregiver', to: '/cases', icon: '👥' },
    { titleKey: 'home.tiles.bedside.title', descKey: 'home.tiles.bedside.desc', icon: '🎙️', soon: true },
    { titleKey: 'home.tiles.emar.title', descKey: 'home.tiles.emar.desc', icon: '💊', soon: true },
  ],
  supervisor: [
    { titleKey: 'home.tiles.intake.title', descKey: 'home.tiles.intake.desc', to: '/intake', icon: '➕' },
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descSupervisor', to: '/cases', icon: '👥' },
    { titleKey: 'home.tiles.staffing.title', descKey: 'home.tiles.staffing.desc', icon: '📊', soon: true },
    { titleKey: 'home.tiles.alerts.title', descKey: 'home.tiles.alerts.desc', icon: '🔔', soon: true },
  ],
  family: [
    { titleKey: 'home.tiles.familyNews.title', descKey: 'home.tiles.cases.descFamily', to: '/cases', icon: '❤️' },
    { titleKey: 'home.tiles.familyMsg.title', descKey: 'home.tiles.familyMsg.desc', icon: '💬', soon: true },
  ],
  system: [
    { titleKey: 'home.tiles.cases.title', descKey: 'home.tiles.cases.descSystem', to: '/cases', icon: '👥' },
    { titleKey: 'home.tiles.tenantAudit.title', descKey: 'home.tiles.tenantAudit.desc', icon: '🛡️', soon: true },
  ],
};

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

      <div className="tile-grid">
        {tiles.map((tile) => {
          const title = t(tile.titleKey);
          return (
            <button
              key={tile.titleKey + tile.descKey}
              className={`tile${tile.soon ? ' tile-soon' : ''}`}
              onClick={() => tile.to && navigate(tile.to)}
              disabled={!tile.to}
              aria-label={tile.soon ? t('home.tileSoonAria', { title, soon: t('common.soon') }) : title}
            >
              <span className="tile-icon" aria-hidden="true">{tile.icon}</span>
              <span className="tile-title">{title}</span>
              <span className="tile-desc">{t(tile.descKey)}</span>
              {tile.soon && <span className="tile-tag">{t('common.soon')}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
