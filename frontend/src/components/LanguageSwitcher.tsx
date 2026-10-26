// 一鍵語言切換（預留 zh-Hant/en）。偏好存 localStorage；切換即時 re-render。
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGS, setLang } from '../i18n';
import type { Lang } from '../i18n';

export default function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  // 顯示「選定語言」為 active（非內容回退的解析語言），切換器語意才正確。
  const current = i18n.language as Lang;
  return (
    <div className="lang-switch" role="group" aria-label={t('app.langSwitchAria')}>
      {SUPPORTED_LANGS.map((lng) => (
        <button
          key={lng}
          type="button"
          className={`lang-btn${current === lng ? ' active' : ''}`}
          aria-pressed={current === lng}
          onClick={() => setLang(lng)}
        >
          {t(`app.lang.${lng}`)}
        </button>
      ))}
    </div>
  );
}
