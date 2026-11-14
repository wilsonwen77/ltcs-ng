// 個案詳情：基本資料 + 最近評估 (Observation)。去敏顯示。
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';
import { getCase, lastSource } from '../api/cases';
import { isOpaquePatientId } from '../api/fhir';
import ClinicalSummaryCard from '../components/ClinicalSummaryCard';
import Icon, { type IconName } from '../components/Icon';
import type { PatientCase } from '../types';

// 照護功能磚設定（陣列驅動，保留全部功能；tone 控制圖標色調分區）。
const CARE_LINKS: { seg: string; key: string; icon: IconName; tone: string }[] = [
  { seg: 'assess', key: 'cases.assess', icon: 'assess', tone: 'care' },
  { seg: 'careplan', key: 'cases.carePlan', icon: 'careplan', tone: 'care' },
  { seg: 'schedule', key: 'cases.schedule', icon: 'calendar', tone: 'care' },
  { seg: 'health', key: 'cases.healthReport', icon: 'health', tone: 'care' },
  { seg: 'body-hub', key: 'cases.bodyHub', icon: 'health', tone: 'vital' },
  { seg: 'assessment-results', key: 'cases.assessmentResults', icon: 'chart', tone: 'care' },
  { seg: 'careplan-view', key: 'cases.carePlanView', icon: 'careplan', tone: 'care' },
  { seg: 'medication', key: 'cases.medication', icon: 'medication', tone: 'med' },
  { seg: 'medication-administration', key: 'cases.medicationAdmin', icon: 'syringe', tone: 'med' },
  { seg: 'service-records', key: 'cases.serviceRecords', icon: 'serviceRecord', tone: 'care' },
  { seg: 'vital-signs', key: 'cases.vitalSigns', icon: 'vitals', tone: 'vital' },
  { seg: 'glucoses', key: 'cases.glucoses', icon: 'glucose', tone: 'vital' },
  { seg: 'fluid-intakes', key: 'cases.fluidIntakes', icon: 'fluid', tone: 'vital' },
  { seg: 'nutrition', key: 'cases.nutrition', icon: 'nutrition', tone: 'care' },
  { seg: 'eliminations', key: 'cases.eliminations', icon: 'elimination', tone: 'care' },
  { seg: 'repositions', key: 'cases.repositions', icon: 'reposition', tone: 'care' },
  { seg: 'hygienes', key: 'cases.hygienes', icon: 'hygiene', tone: 'care' },
  { seg: 'wounds', key: 'cases.wounds', icon: 'wound', tone: 'risk' },
  { seg: 'falls', key: 'cases.falls', icon: 'fall', tone: 'risk' },
  { seg: 'incidents', key: 'cases.incidents', icon: 'safety', tone: 'risk' },
  { seg: 'restraints', key: 'cases.restraints', icon: 'restraint', tone: 'risk' },
  { seg: 'pain', key: 'cases.pain', icon: 'pain', tone: 'risk' },
  { seg: 'allergies', key: 'cases.allergies', icon: 'allergy', tone: 'risk' },
  { seg: 'conditions', key: 'cases.conditions', icon: 'conditions', tone: 'care' },
  { seg: 'immunizations', key: 'cases.immunizations', icon: 'immunization', tone: 'care' },
  { seg: 'handovers', key: 'cases.handovers', icon: 'handover', tone: 'care' },
  { seg: 'devices', key: 'cases.devices', icon: 'device', tone: 'care' },
  { seg: 'caregiver-support', key: 'cases.caregiverSupport', icon: 'careplan', tone: 'care' },
  { seg: 'respite', key: 'cases.respite', icon: 'calendar', tone: 'care' },
  { seg: 'assistive-device-registration', key: 'cases.assistiveDeviceRegistration', icon: 'device', tone: 'care' },
  { seg: 'charge-items', key: 'cases.chargeItems', icon: 'charge', tone: 'ops' },
  { seg: 'bed-assignments', key: 'cases.bedAssignments', icon: 'residents', tone: 'ops' },
  { seg: 'appointments', key: 'cases.appointments', icon: 'calendar', tone: 'care' },
  { seg: 'transport', key: 'cases.transport', icon: 'calendar', tone: 'ops' },
];

// T2 iPhone 式收斂：床邊高頻 6 磚先行，其餘收進「更多」（全部功能仍可達、不刪頁）。
const HIGH_FREQ_SEGS = new Set<string>([
  'vital-signs',
  'medication-administration',
  'service-records',
  'handovers',
  'wounds',
  'careplan',
]);
const PRIMARY_LINKS = CARE_LINKS.filter((l) => HIGH_FREQ_SEGS.has(l.seg));
const MORE_LINKS = CARE_LINKS.filter((l) => !HIGH_FREQ_SEGS.has(l.seg));

export default function PatientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { session } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [c, setC] = useState<PatientCase | undefined>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('mock');
  const [showAllCare, setShowAllCare] = useState(false); // T2：展開其餘功能磚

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
      </div>

      <header className="detail-head">
        <div className="detail-head-lead">
          <span className="detail-avatar" data-sex={c.gender} aria-hidden="true"><Icon name="residents" size={26} /></span>
          <div>
            <h1>{c.displayName}</h1>
            <p className="muted">
              {c.statusLabel}
              {c.lastAssessmentDate ? ` · ${t('cases.recentAssessment', { date: c.lastAssessmentDate })}` : ''}
            </p>
          </div>
        </div>
        <span className={`source-pill ${source}`}>
          {source === 'mock' ? t('cases.sourceMockShort') : 'FHIR'}
        </span>
      </header>

      <ClinicalSummaryCard patientId={id!} />

      <section className="card" aria-labelledby="sec-care">
        <h2 id="sec-care">{t('cases.careFunctions')}</h2>
        <div className="care-tiles">
          {(showAllCare ? CARE_LINKS : PRIMARY_LINKS).map((l) => (
            <button
              key={l.seg}
              type="button"
              className={`care-tile tone-${l.tone}`}
              onClick={() => navigate(`/cases/${encodeURIComponent(id!)}/${l.seg}`)}
              aria-label={t(l.key as never)}
            >
              <span className="care-tile-ic"><Icon name={l.icon} /></span>
              <span className="care-tile-label">{t(l.key as never)}</span>
            </button>
          ))}
        </div>
        {MORE_LINKS.length > 0 && (
          // i18n：先用白話字串，另案補 i18n key（不影響功能）。
          <button
            type="button"
            className="btn-text care-more"
            aria-expanded={showAllCare}
            onClick={() => setShowAllCare((v) => !v)}
          >
            {showAllCare ? '收合' : `更多功能（${MORE_LINKS.length}）`}
          </button>
        )}
      </section>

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
