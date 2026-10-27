import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toBinding, type DrugBinding, type DrugCandidate } from '../api/medication';
import QuickSelect from '../components/medication/QuickSelect';
import MedicationDetail from '../components/medication/MedicationDetail';
import { pushRecent, readFavorites, readRecent, toggleFavorite } from '../lib/recentDrugs';

export default function MedicationPage() {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<{ binding: DrugBinding; candidate: DrugCandidate } | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [recent, setRecent] = useState<DrugCandidate[]>(() => readRecent());
  const [favorites, setFavorites] = useState<DrugCandidate[]>(() => readFavorites());

  const pick = (candidate: DrugCandidate) => {
    setSelected({ binding: toBinding(candidate), candidate });
    setShowDetail(false); // 回到層1 只顯藥名
    setRecent(pushRecent(candidate));
  };

  const favCodes = new Set(favorites.map((c) => c.nhiCode));
  // 捷徑列：我的最愛在前，近期查看排除已在最愛者，避免重複。
  const recentOnly = recent.filter((c) => !favCodes.has(c.nhiCode));
  // 常用度優先排序來源：最愛＋近期的健保碼（去重），餵給 QuickSelect 置頂（SPEC §五）。
  const priorityCodes = [...new Set([...favorites, ...recent].map((c) => c.nhiCode))];

  const chip = (candidate: DrugCandidate, starred: boolean) => (
    <span className="med-chip" key={candidate.nhiCode}>
      <button type="button" className="med-chip-pick" onClick={() => pick(candidate)}
        title={t('medication.shortcuts.pick', { name: candidate.nameZh })}>
        {candidate.nameZh}
      </button>
      <button type="button" className={`med-chip-star${starred ? ' on' : ''}`}
        aria-pressed={starred}
        aria-label={t(starred ? 'medication.shortcuts.unstar' : 'medication.shortcuts.star')}
        onClick={() => setFavorites(toggleFavorite(candidate))}>
        {starred ? '★' : '☆'}
      </button>
    </span>
  );

  return (
    <div className="intake-page medication-page">
      <header className="list-head"><h1>{t('medication.page.title')}</h1></header>
      <p className="muted">{t('medication.page.intro')}</p>
      <section className="card" aria-label={t('medication.quickSelect.label')}>
        <QuickSelect onSelect={(_binding, candidate) => pick(candidate)} priorityCodes={priorityCodes} />
      </section>

      {(favorites.length > 0 || recentOnly.length > 0) && (
        <section className="card med-shortcuts" aria-label={t('medication.shortcuts.favorites')}>
          {favorites.length > 0 && (
            <div className="med-chip-group">
              <h2 className="med-detail-sub">{t('medication.shortcuts.favorites')}</h2>
              <div className="med-chips">{favorites.map((c) => chip(c, true))}</div>
            </div>
          )}
          {recentOnly.length > 0 && (
            <div className="med-chip-group">
              <h2 className="med-detail-sub">{t('medication.shortcuts.recent')}</h2>
              <div className="med-chips">{recentOnly.map((c) => chip(c, false))}</div>
            </div>
          )}
        </section>
      )}

      {selected && (
        <section className="card" aria-live="polite">
          <h2>{t('medication.quickSelect.selected', { name: selected.candidate.nameZh })}</h2>
          <p className="muted">{selected.binding.coding[0].system} · {selected.binding.coding[0].code}</p>
          <div className="med-detail-actions">
            <button type="button" className="btn-primary" aria-expanded={showDetail}
              onClick={() => setShowDetail((open) => !open)}>
              {showDetail ? t('medication.detail.back') : t('medication.detail.title')}
            </button>
          </div>
          {showDetail && <MedicationDetail candidate={selected.candidate} />}
        </section>
      )}
    </div>
  );
}
