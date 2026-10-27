import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getDrug, type Drug, type DrugCandidate } from '../../api/medication';

export interface MedicationDetailProps {
  /** 候選藥：提供健保碼與即時顯示名；完整詳細（外觀圖／仿單連結／結構欄位）由正式後端 getDrug 即時取回。 */
  candidate: DrugCandidate;
}

type DetailStatus = 'loading' | 'ready' | 'notfound' | 'error';

/**
 * 藥品三層詳細頁（SPEC §一之一，Wilson 2026-10-27）：
 *  層1 列表：藥名（由 QuickSelect 候選呈現，不在本元件）。
 *  層2 詳細：點「詳細」→ getDrug 載入 → 卡片顯示藥品外觀圖（appearanceImageUrl）＋結構欄位。
 *  層3 仿單：再點「看完整仿單」→ on-demand 內嵌 PDF 檢視器（monographPdfUrl），附開新分頁 fallback。
 * 資料一律來自正式主檔 API（source=live），無 mock；外觀圖／仿單為官方連結，以 no-referrer 載入、不外送 PII。
 */
export default function MedicationDetail({ candidate }: MedicationDetailProps) {
  const { t } = useTranslation();
  const [drug, setDrug] = useState<Drug | null>(null);
  const [status, setStatus] = useState<DetailStatus>('loading');
  const [monographOpen, setMonographOpen] = useState(false);
  const [cartonOpen, setCartonOpen] = useState(false);
  const reqSeq = useRef(0);

  useEffect(() => {
    const seq = ++reqSeq.current;
    setStatus('loading');
    setDrug(null);
    setMonographOpen(false);
    setCartonOpen(false);
    getDrug(candidate.nhiCode)
      .then((loaded) => {
        if (reqSeq.current !== seq) return; // 切換藥品時讓晚回結果失效
        if (!loaded) { setStatus('notfound'); return; }
        setDrug(loaded);
        setStatus('ready');
      })
      .catch(() => {
        if (reqSeq.current !== seq) return;
        setStatus('error');
      });
  }, [candidate.nhiCode]);

  if (status === 'loading') {
    return <p className="muted" role="status">{t('medication.detail.loading')}</p>;
  }
  if (status === 'notfound') {
    return <p className="muted" role="status">{t('medication.detail.notFound')}</p>;
  }
  if (status === 'error' || !drug) {
    return <p className="alert" role="alert">{t('medication.detail.errGeneric')}</p>;
  }

  const rows: Array<{ label: string; value: string }> = [
    { label: t('medication.detail.fields.form'), value: drug.form },
    { label: t('medication.detail.fields.dose'), value: drug.doseUnit ? `${drug.dose} ${drug.doseUnit}` : drug.dose },
    { label: t('medication.detail.fields.ingredients'), value: drug.ingredient },
    { label: t('medication.detail.fields.manufacturer'), value: drug.manufacturer },
    { label: t('medication.detail.fields.nhiCode'), value: drug.nhiCode },
    { label: t('medication.detail.fields.licenseNo'), value: drug.licenseNo },
    { label: t('medication.detail.fields.atc'), value: drug.atcLabel ? `${drug.atcCode} ${drug.atcLabel}` : drug.atcCode },
    { label: t('medication.detail.fields.indication'), value: drug.indication },
    { label: t('medication.detail.fields.dosage'), value: drug.dosage },
  ].filter((row) => row.value && row.value.trim() !== ''); // 只顯示正式主檔真有的欄位，不捏資料

  return (
    <div className="med-detail" aria-live="polite">
      <div className="med-detail-head">
        <h2 className="med-detail-title">{drug.nameZh}</h2>
        {drug.nameEn && <p className="med-detail-en muted">{drug.nameEn}</p>}
        <div className="med-detail-tags">
          {drug.highAlert && <span className="tag tag-high-alert">{t('medication.quickSelect.highAlert')}</span>}
          {drug.highAlert === null && <span className="tag">{t('medication.quickSelect.highAlertUnknown')}</span>}
          {drug.controlled && <span className="tag tag-controlled">{t('medication.quickSelect.controlled')}</span>}
        </div>
      </div>

      <section className="med-detail-appearance" aria-label={t('medication.detail.appearance')}>
        <h3 className="med-detail-sub">{t('medication.detail.appearance')}</h3>
        {drug.appearanceImageUrl ? (
          <img
            className="med-detail-img"
            src={drug.appearanceImageUrl}
            alt={`${drug.nameZh} ${t('medication.detail.appearance')}`}
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        ) : (
          <p className="muted med-detail-noimg">{t('medication.detail.noImage')}</p>
        )}
      </section>

      {rows.length > 0 && (
        <dl className="med-detail-fields">
          {rows.map((row) => (
            <div className="med-detail-field" key={row.label}>
              <dt className="muted">{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="med-detail-actions">
        {drug.monographPdfUrl ? (
          <button
            type="button"
            className="btn-primary"
            aria-expanded={monographOpen}
            onClick={() => setMonographOpen((open) => !open)}
          >
            {monographOpen ? t('medication.detail.close') : t('medication.detail.viewMonograph')}
          </button>
        ) : (
          <p className="muted">{t('medication.detail.noMonograph')}</p>
        )}
        {/* 外盒為次要層：有檔才給按鈕，比照仿單 on-demand；無檔顯 fallback、不假裝有。 */}
        {drug.cartonPdfUrl ? (
          <button
            type="button"
            className="btn-text"
            aria-expanded={cartonOpen}
            onClick={() => setCartonOpen((open) => !open)}
          >
            {cartonOpen ? t('medication.detail.close') : t('medication.detail.viewCarton')}
          </button>
        ) : (
          <p className="muted">{t('medication.detail.noCarton')}</p>
        )}
      </div>

      {monographOpen && drug.monographPdfUrl && (
        <section className="med-monograph" aria-label={t('medication.detail.monographTitle')}>
          <div className="med-monograph-head">
            <h3 className="med-detail-sub">{t('medication.detail.monographTitle')}</h3>
            <a
              className="btn-text"
              href={drug.monographPdfUrl}
              target="_blank"
              rel="noreferrer"
            >
              {t('medication.detail.openNewTab')}
            </a>
          </div>
          <iframe
            className="med-monograph-frame"
            src={drug.monographPdfUrl}
            title={`${drug.nameZh} ${t('medication.detail.monographTitle')}`}
            referrerPolicy="no-referrer"
          />
        </section>
      )}

      {cartonOpen && drug.cartonPdfUrl && (
        <section className="med-monograph" aria-label={t('medication.detail.viewCarton')}>
          <div className="med-monograph-head">
            <h3 className="med-detail-sub">{t('medication.detail.viewCarton')}</h3>
            <a className="btn-text" href={drug.cartonPdfUrl} target="_blank" rel="noreferrer">
              {t('medication.detail.openNewTab')}
            </a>
          </div>
          <iframe
            className="med-monograph-frame"
            src={drug.cartonPdfUrl}
            title={`${drug.nameZh} ${t('medication.detail.viewCarton')}`}
            referrerPolicy="no-referrer"
          />
        </section>
      )}
    </div>
  );
}
