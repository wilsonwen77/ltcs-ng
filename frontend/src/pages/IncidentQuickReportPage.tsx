import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { useApp } from '../state/AppState';
import {
  createIncident,
  INCIDENT_TYPES,
  INCIDENT_SEVERITIES,
  INCIDENT_LOCATIONS,
  INCIDENT_BODYSITES,
  type IncidentBodySite,
  type IncidentLocation,
  type IncidentSeverity,
  type IncidentType,
} from '../api/incident';
import type { PatientCase } from '../types';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

// 類型大圖示（emoji，床邊戴手套可點）。
const TYPE_ICON: Record<IncidentType, string> = {
  fall: '🤕', 'pressure-injury': '🩹', choking: '😮‍💨', wander: '🚶', conflict: '💢', other: '❓',
};

/**
 * 全域「🆘 意外快報」引導頁（① 快捷捕捉層）。
 * 不必先進個案；5 欄短流程：類型→住民→嚴重度→(選填)部位/地點/經過→送出。
 * 進階欄位事後可補、不擋送出。送出即自動建內部通知 Task（② 事件編排）。
 */
export default function IncidentQuickReportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { subsystem } = useApp();
  const [cases, setCases] = useState<PatientCase[]>([]);
  const [incidentType, setIncidentType] = useState<IncidentType | ''>('');
  const [patientId, setPatientId] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('minor');
  const [where, setWhere] = useState<IncidentLocation | ''>('');
  const [bodySite, setBodySite] = useState<IncidentBodySite | ''>('');
  const [narrative, setNarrative] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });

  useEffect(() => {
    let live = true;
    listCases(subsystem).then((cs) => { if (live) setCases(cs); }).catch(() => { if (live) setCases([]); });
    return () => { live = false; };
  }, [subsystem]);

  const canSubmit = useMemo(() => incidentType !== '' && patientId !== '' && submit.kind !== 'busy', [incidentType, patientId, submit.kind]);

  async function onSubmit() {
    if (!canSubmit || incidentType === '') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createIncident({
        patientId, incidentType, severity,
        where: where || undefined,
        bodySite: bodySite || undefined,
        narrative: narrative.trim() || undefined,
        actionTaken: actionTaken.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (x: IncidentType) => t(`incident.types.${x}`);
  const sevLabel = (x: IncidentSeverity) => t(`incident.severities.${x}`);
  const locLabel = (x: IncidentLocation) => t(`incident.locations.${x}`);
  const siteLabel = (x: IncidentBodySite) => t(`incident.bodySites.${x}`);

  if (submit.kind === 'ok') {
    return (
      <div className="intake-page incident-quick">
        <header className="list-head"><h1>{t('incident.quickTitle')}</h1></header>
        <section className="card">
          <p role="status">{t('incident.added', { id: submit.id })}</p>
          <div className="detail-actions">
            <button type="button" className="btn-primary" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}/incidents`)}>{t('incident.viewCase')}</button>
            <button type="button" className="btn-text" onClick={() => setSubmit({ kind: 'idle' })}>{t('incident.reportAnother')}</button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="intake-page incident-quick">
      <header className="list-head"><h1>🆘 {t('incident.quickTitle')}</h1></header>
      <p className="muted">{t('incident.quickIntro')}</p>

      {/* ① 類型大圖示 */}
      <section className="card" aria-label={t('incident.typeLabel')}>
        <h2>{t('incident.step1')}</h2>
        <div className="incident-type-grid">
          {INCIDENT_TYPES.map((x) => (
            <button
              key={x}
              type="button"
              className={`incident-type-btn${incidentType === x ? ' active' : ''}`}
              aria-pressed={incidentType === x}
              onClick={() => setIncidentType(x)}
            >
              <span className="incident-type-ic" aria-hidden="true">{TYPE_ICON[x]}</span>
              <span>{typeLabel(x)}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ② 住民（必選） */}
      <section className="card" aria-label={t('incident.patientLabel')}>
        <h2>{t('incident.step2')}</h2>
        <label className="field">
          <span>{t('incident.patientLabel')}</span>
          <select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
            <option value="">{t('incident.patientPlaceholder')}</option>
            {cases.map((c) => <option key={c.id} value={c.id}>{c.displayName}</option>)}
          </select>
        </label>
      </section>

      {/* ③ 嚴重度 */}
      <section className="card" aria-label={t('incident.severityLabel')}>
        <h2>{t('incident.step3')}</h2>
        <div className="incident-sev-row">
          {INCIDENT_SEVERITIES.map((x) => (
            <button
              key={x}
              type="button"
              className={`incident-sev-btn sev-${x}${severity === x ? ' active' : ''}`}
              aria-pressed={severity === x}
              onClick={() => setSeverity(x)}
            >
              {sevLabel(x)}
            </button>
          ))}
        </div>
      </section>

      {/* ④ 進階（選填、不擋送出） */}
      <section className="card" aria-label={t('incident.step4')}>
        <h2>{t('incident.step4')} <span className="muted">{t('incident.optionalHint')}</span></h2>
        <label className="field">
          <span>{t('incident.whereLabel')}</span>
          <select value={where} onChange={(e) => setWhere(e.target.value as IncidentLocation | '')}>
            <option value="">{t('incident.optionNone')}</option>
            {INCIDENT_LOCATIONS.map((x) => <option key={x} value={x}>{locLabel(x)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('incident.bodySiteLabel')}</span>
          <select value={bodySite} onChange={(e) => setBodySite(e.target.value as IncidentBodySite | '')}>
            <option value="">{t('incident.optionNone')}</option>
            {INCIDENT_BODYSITES.map((x) => <option key={x} value={x}>{siteLabel(x)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('incident.narrativeLabel')}</span>
          <textarea value={narrative} maxLength={2000} onChange={(e) => setNarrative(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('incident.actionLabel')}</span>
          <textarea value={actionTaken} maxLength={2000} onChange={(e) => setActionTaken(e.target.value)} />
        </label>
      </section>

      {/* ⑤ 送出 */}
      <section className="card">
        <button type="button" className="btn-primary btn-lg" disabled={!canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('incident.adding') : t('incident.submit')}
        </button>
        {!canSubmit && submit.kind !== 'busy' && <p className="muted">{t('incident.needTypeAndPatient')}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('incident.failed')}</p>}
      </section>
    </div>
  );
}
