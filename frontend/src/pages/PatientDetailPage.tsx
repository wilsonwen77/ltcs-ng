// 個案詳情：基本資料 + 最近評估 (Observation)。去敏顯示。
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';
import { getCase, lastSource } from '../api/cases';
import { isOpaquePatientId } from '../api/fhir';
import ClinicalSummaryCard from '../components/ClinicalSummaryCard';
import type { PatientCase } from '../types';

export default function PatientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { session } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [c, setC] = useState<PatientCase | undefined>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('mock');

  // storage:A：資料靠 httpOnly cookie；🔴 去敏：id 非 opaque（可能是真名，如直接貼 /cases/王大明）
  //   → 不以該 id 查詢或回顯，視為找不到（避免把真名用於請求/畫面）。
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(false);
    if (!isOpaquePatientId(id)) {
      setC(undefined);
      setLoading(false);
      return;
    }
    getCase(id)
      .then((row) => {
        if (!alive) return;
        setC(row);
        setSource(lastSource);
        setLoading(false);
      })
      // 🔴 F3 fail-closed：PROD 401/503 失敗必須停 loading＋顯錯，不得永久轉圈、不退 mock。
      .catch(() => {
        if (!alive) return;
        setC(undefined);
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, session]);

  // 🔴 去敏：route id 非 opaque（可能是真名）→ replace 導回清單，將真名從 URL 清除。
  if (!isOpaquePatientId(id)) return <Navigate to="/cases" replace />;
  if (loading) return <p className="muted">{t('common.loading')}</p>;
  if (loadError)
    return (
      <div className="detail-page">
        <p className="muted" role="alert">{t('cases.errLoad')}</p>
        <button className="btn-text" onClick={() => navigate('/cases')}>
          {t('common.back')}
        </button>
      </div>
    );
  if (!c)
    return (
      <div className="detail-page">
        <p className="muted">{t('cases.notFound')}</p>
        <button className="btn-text" onClick={() => navigate('/cases')}>
          {t('common.back')}
        </button>
      </div>
    );

  const dash = t('common.dash');
  const genderLabel =
    c.gender === 'female' ? t('common.genderFemale') : c.gender === 'male' ? t('common.genderMale') : dash;
  const basics: [string, string | null][] = [
    [t('cases.fields.gender'), genderLabel],
    [t('cases.fields.age'), c.age != null ? t('cases.ageUnit', { age: c.age }) : dash],
    [t('cases.fields.bed'), c.bed ?? dash],
    [t('cases.fields.cms'), c.cmsLevel ?? dash],
    [t('cases.fields.disability'), c.disabilityDegree ?? dash],
    [t('cases.fields.living'), c.livingStatus ?? dash],
    [t('cases.fields.language'), c.language ?? dash],
    [t('cases.fields.welfare'), c.welfare ?? dash],
    [t('cases.fields.contactRelation'), c.primaryContactRelation ?? dash],
    [t('cases.fields.agencyType'), c.agencyType],
  ];

  return (
    <div className="detail-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate('/cases')} aria-label={t('cases.backToListAria')}>
          {t('common.back')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/assess`)}
          aria-label={t('cases.assess')}
        >
          {t('cases.assess')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/careplan`)}
          aria-label={t('cases.carePlan')}
        >
          {t('cases.carePlan')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/schedule`)}
          aria-label={t('cases.schedule')}
        >
          {t('cases.schedule')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/health`)}
          aria-label={t('cases.healthReport')}
        >
          {t('cases.healthReport')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/assessment-results`)}
          aria-label={t('cases.assessmentResults')}
        >
          {t('cases.assessmentResults')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/careplan-view`)}
          aria-label={t('cases.carePlanView')}
        >
          {t('cases.carePlanView')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/medication`)}
          aria-label={t('cases.medication')}
        >
          {t('cases.medication')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/service-records`)}
          aria-label={t('cases.serviceRecords')}
        >
          {t('cases.serviceRecords')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/medication-administration`)}
          aria-label={t('cases.medicationAdmin')}
        >
          {t('cases.medicationAdmin')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/vital-signs`)}
          aria-label={t('cases.vitalSigns')}
        >
          {t('cases.vitalSigns')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/handovers`)}
          aria-label={t('cases.handovers')}
        >
          {t('cases.handovers')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/nutrition`)}
          aria-label={t('cases.nutrition')}
        >
          {t('cases.nutrition')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/allergies`)}
          aria-label={t('cases.allergies')}
        >
          {t('cases.allergies')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/conditions`)}
          aria-label={t('cases.conditions')}
        >
          {t('cases.conditions')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/immunizations`)}
          aria-label={t('cases.immunizations')}
        >
          {t('cases.immunizations')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/wounds`)}
          aria-label={t('cases.wounds')}
        >
          {t('cases.wounds')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/falls`)}
          aria-label={t('cases.falls')}
        >
          {t('cases.falls')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/repositions`)}
          aria-label={t('cases.repositions')}
        >
          {t('cases.repositions')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/eliminations`)}
          aria-label={t('cases.eliminations')}
        >
          {t('cases.eliminations')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/fluid-intakes`)}
          aria-label={t('cases.fluidIntakes')}
        >
          {t('cases.fluidIntakes')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/hygienes`)}
          aria-label={t('cases.hygienes')}
        >
          {t('cases.hygienes')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/charge-items`)}
          aria-label={t('cases.chargeItems')}
        >
          {t('cases.chargeItems')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/restraints`)}
          aria-label={t('cases.restraints')}
        >
          {t('cases.restraints')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/pain`)}
          aria-label={t('cases.pain')}
        >
          {t('cases.pain')}
        </button>
        <button
          type="button"
          className="btn-text"
          onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/devices`)}
          aria-label={t('cases.devices')}
        >
          {t('cases.devices')}
        </button>
      </div>

      <header className="detail-head">
        <div>
          <h1>{c.displayName}</h1>
          <p className="muted">
            {c.statusLabel}
            {c.lastAssessmentDate ? ` · ${t('cases.recentAssessment', { date: c.lastAssessmentDate })}` : ''}
          </p>
        </div>
        <span className={`source-pill ${source}`}>
          {source === 'mock' ? t('cases.sourceMockShort') : 'FHIR'}
        </span>
      </header>

      <ClinicalSummaryCard patientId={id!} />

      <section className="card" aria-labelledby="sec-basic">
        <h2 id="sec-basic">{t('cases.basicsTitle')}</h2>
        <dl className="kv">
          {basics.map(([k, v]) => (
            <div className="kv-row" key={k}>
              <dt>{k}</dt>
              <dd>{v || dash}</dd>
            </div>
          ))}
        </dl>
      </section>

      {c.conditions.length > 0 && (
        <section className="card" aria-labelledby="sec-cond">
          <h2 id="sec-cond">{t('cases.historyTitle')}</h2>
          <ul className="cond-list">
            {c.conditions.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="sec-obs">
        <h2 id="sec-obs">{t('cases.obsTitle')}</h2>
        {c.observations.length === 0 ? (
          <p className="muted">{t('cases.obsEmpty')}</p>
        ) : (
          <ul className="obs-list">
            {c.observations.map((o, i) => (
              <li className="obs-row" key={`${o.code}-${i}`}>
                <span className="obs-name">{o.display}</span>
                <span className="obs-value">{o.value}</span>
                <span className="obs-date">{o.effective}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
