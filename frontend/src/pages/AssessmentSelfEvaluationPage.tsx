import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  listSelfEvaluations,
  lastSource,
  SELF_EVAL_SERVICE_TYPES,
  SELF_EVAL_SECTIONS,
  type SelfEvalRow,
  type SelfEvalServiceType,
} from '../api/assessmentSelfEvaluation';

/**
 * 機構評鑑自評表（結構骨架）：服務類型（居家/社區/住宿）× 四大項（經營管理效能／專業照護品質／
 * 安全環境設備／個案權益保障），服務類型分別計分概念。
 * 🔴 不顯示官方配分數字（紅線待官方正本）；本頁僅做自評表結構與逐題答案/狀態骨架。
 */
export default function AssessmentSelfEvaluationPage() {
  const { t } = useTranslation();
  const [serviceType, setServiceType] = useState<SelfEvalServiceType>('residential');
  const [rows, setRows] = useState<SelfEvalRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('live');

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listSelfEvaluations(serviceType)
      .then((r) => { if (live) { setRows(r); setSource(lastSource); } })
      .catch(() => { if (live) setLoadErr(true); });
    return () => { live = false; };
  }, [serviceType]);

  const bySection = useMemo(() => {
    const m = new Map<string, SelfEvalRow[]>();
    for (const s of SELF_EVAL_SECTIONS) m.set(s, []);
    for (const r of rows) m.get(r.section)?.push(r);
    return m;
  }, [rows]);

  return (
    <div className="intake-page self-evaluation-page">
      <header className="list-head">
        <h1>{t('selfEvaluation.title')}</h1>
        {!loadErr && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('selfEvaluation.sourceMock') : t('selfEvaluation.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('selfEvaluation.intro')}</p>
      {/* 🔴 服務類型分別計分；官方配分待官方正本，本頁不顯示配分數字。 */}
      <p className="muted">{t('selfEvaluation.scoringNote')}</p>
      {loadErr && <p className="alert" role="alert">{t('selfEvaluation.loadErr')}</p>}

      <div className="subsystem-switch" role="tablist" aria-label={t('selfEvaluation.serviceTypeAria')}>
        {SELF_EVAL_SERVICE_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            role="tab"
            aria-selected={serviceType === type}
            className={`subsystem-tab${serviceType === type ? ' active' : ''}`}
            onClick={() => setServiceType(type)}
          >
            {t(`selfEvaluation.serviceTypes.${type}`)}
          </button>
        ))}
      </div>

      {SELF_EVAL_SECTIONS.map((section) => {
        const items = bySection.get(section) ?? [];
        return (
          <section className="card" key={section} aria-label={t(`selfEvaluation.sections.${section}`)}>
            <h2>{t(`selfEvaluation.sections.${section}`)}</h2>
            {items.length === 0 ? (
              <p className="muted">{t('selfEvaluation.sectionEmpty')}</p>
            ) : (
              <table className="compare-table" aria-label={t(`selfEvaluation.sections.${section}`)}>
                <thead>
                  <tr>
                    <th>{t('selfEvaluation.colQuestion')}</th>
                    <th>{t('selfEvaluation.colAnswer')}</th>
                    <th>{t('selfEvaluation.colStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id}>
                      <td>{r.questionText || r.questionCode}</td>
                      <td>{r.answer || t('common.dash')}</td>
                      <td>
                        <span className={`status-pill ${r.status === 'completed' ? '' : 'urgent'}`}>
                          {t(`selfEvaluation.status.${r.status}`)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
