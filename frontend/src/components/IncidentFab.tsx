import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';

/**
 * 全域浮動「🆘 意外快報」入口（① 快捷捕捉層）。
 * 床邊/現場隨處可點，不必先進個案。僅登入後顯示；在快報頁本身隱藏避免重複。
 */
export default function IncidentFab() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { session } = useApp();
  if (!session) return null;
  if (location.pathname === '/incident-report') return null;
  return (
    <button
      type="button"
      className="incident-fab"
      aria-label={t('incident.fabAria')}
      title={t('incident.fabAria')}
      onClick={() => navigate('/incident-report')}
    >
      <span className="incident-fab-ic" aria-hidden="true">🆘</span>
      <span className="incident-fab-text">{t('incident.fab')}</span>
    </button>
  );
}
