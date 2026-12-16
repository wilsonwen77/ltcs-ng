// DEMO-only top banner: makes it unmistakable that this is sample data, not real
// patients. Shown ONLY when the build sets VITE_DEMO_BANNER=1 (the demo build), so
// a real production build never carries it. Pure display; no data, no logic.
import { useTranslation } from 'react-i18next';

const SHOW_DEMO_BANNER = import.meta.env.VITE_DEMO_BANNER === '1';

export default function DemoBanner() {
  const { t } = useTranslation();
  if (!SHOW_DEMO_BANNER) return null;
  return (
    <div className="demo-banner" role="note" aria-label={t('demo.bannerText')}>
      {t('demo.bannerText')}
    </div>
  );
}
