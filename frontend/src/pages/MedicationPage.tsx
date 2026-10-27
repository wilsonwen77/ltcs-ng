import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DrugBinding, DrugCandidate } from '../api/medication';
import QuickSelect from '../components/medication/QuickSelect';
import MedicationDetail from '../components/medication/MedicationDetail';

export default function MedicationPage() {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<{ binding: DrugBinding; candidate: DrugCandidate } | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  return (
    <div className="intake-page medication-page">
      <header className="list-head"><h1>{t('medication.page.title')}</h1></header>
      <p className="muted">{t('medication.page.intro')}</p>
      <section className="card" aria-label={t('medication.quickSelect.label')}>
        <QuickSelect
          onSelect={(binding, candidate) => {
            setSelected({ binding, candidate });
            setShowDetail(false); // 換藥時收合詳細，回到層1 只顯藥名
          }}
        />
      </section>
      {selected && (
        <section className="card" aria-live="polite">
          <h2>{t('medication.quickSelect.selected', { name: selected.candidate.nameZh })}</h2>
          <p className="muted">{selected.binding.coding[0].system} · {selected.binding.coding[0].code}</p>
          <div className="med-detail-actions">
            <button
              type="button"
              className="btn-primary"
              aria-expanded={showDetail}
              onClick={() => setShowDetail((open) => !open)}
            >
              {showDetail ? t('medication.detail.back') : t('medication.detail.title')}
            </button>
          </div>
          {showDetail && <MedicationDetail candidate={selected.candidate} />}
        </section>
      )}
    </div>
  );
}
