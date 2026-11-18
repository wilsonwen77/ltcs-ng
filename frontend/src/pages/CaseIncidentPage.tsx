import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createIncident,
  listIncidents,
  INCIDENT_TYPES,
  INCIDENT_SEVERITIES,
  INCIDENT_LOCATIONS,
  INCIDENT_BODYSITES,
  INCIDENT_ACCIDENT_CATEGORIES,
  INCIDENT_INJURY_SEVERITIES,
  type IncidentAccidentCategory,
  type IncidentBodySite,
  type IncidentInjurySeverity,
  type IncidentLocation,
  type IncidentRegulatory,
  type IncidentRow,
  type IncidentSeverity,
  type IncidentType,
} from '../api/incident';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseIncidentPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [incidentType, setIncidentType] = useState<IncidentType>('fall');
  const [severity, setSeverity] = useState<IncidentSeverity>('minor');
  const [where, setWhere] = useState<IncidentLocation | ''>('');
  const [bodySite, setBodySite] = useState<IncidentBodySite | ''>('');
  const [narrative, setNarrative] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  // CR-17 法規事件單（選填展開；一旦啟用，後端要求 類別/嚴重度/評估人員/評估日期 四必填）。
  const [regOpen, setRegOpen] = useState(false);
  const [occurredAt, setOccurredAt] = useState('');
  const [accidentCategory, setAccidentCategory] = useState<IncidentAccidentCategory | ''>('');
  const [injurySeverity, setInjurySeverity] = useState<IncidentInjurySeverity | ''>('');
  const [assessorId, setAssessorId] = useState('');
  const [assessmentDate, setAssessmentDate] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [rootCauseAnalysis, setRootCauseAnalysis] = useState('');
  const [improvement, setImprovement] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<IncidentRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listIncidents(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const regulatory: IncidentRegulatory | undefined = regOpen
        ? {
            accidentCategory: accidentCategory || undefined,
            injurySeverity: injurySeverity || undefined,
            assessorId: assessorId.trim() || undefined,
            assessmentDate: assessmentDate || undefined,
            followUp: followUp.trim() || undefined,
            followUpDate: followUpDate || undefined,
            rootCauseAnalysis: rootCauseAnalysis.trim() || undefined,
            improvement: improvement.trim() || undefined,
            supervisorId: supervisorId.trim() || undefined,
          }
        : undefined;
      const created = await createIncident({
        patientId, incidentType, severity,
        where: where || undefined,
        bodySite: bodySite || undefined,
        narrative: narrative.trim() || undefined,
        actionTaken: actionTaken.trim() || undefined,
        occurredAt: regOpen && occurredAt ? occurredAt : undefined,
        regulatory,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setNarrative('');
      setActionTaken('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (x: IncidentType) => t(`incident.types.${x}`);
  const sevLabel = (x: IncidentSeverity) => t(`incident.severities.${x}`);
  const locLabel = (x: IncidentLocation) => t(`incident.locations.${x}`);
  const siteLabel = (x: IncidentBodySite) => t(`incident.bodySites.${x}`);

  return (
    <div className="intake-page incident-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('incident.caseTitle')}</h1></header>
      <p className="muted">{t('incident.caseIntro')}</p>

      <section className="card" aria-label={t('incident.add')}>
        <label className="field">
          <span>{t('incident.typeLabel')}</span>
          <select value={incidentType} onChange={(e) => setIncidentType(e.target.value as IncidentType)}>
            {INCIDENT_TYPES.map((x) => <option key={x} value={x}>{typeLabel(x)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('incident.severityLabel')}</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
            {INCIDENT_SEVERITIES.map((x) => <option key={x} value={x}>{sevLabel(x)}</option>)}
          </select>
        </label>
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

        {/* CR-17 法規事件單（選填展開） */}
        <label className="field-check">
          <input type="checkbox" checked={regOpen} onChange={(e) => setRegOpen(e.target.checked)} />
          <span>{t('incident.regToggle')}</span>
        </label>
        {regOpen && (
          <div className="incident-reg">
            <p className="muted">{t('incident.regHint')}</p>
            <label className="field">
              <span>{t('incident.occurredAtLabel')}*</span>
              <input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.accidentCategoryLabel')}*</span>
              <select value={accidentCategory} onChange={(e) => setAccidentCategory(e.target.value as IncidentAccidentCategory | '')}>
                <option value="">{t('incident.optionNone')}</option>
                {INCIDENT_ACCIDENT_CATEGORIES.map((x) => <option key={x} value={x}>{t(`incident.accidentCategories.${x}`)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t('incident.injurySeverityLabel')}*</span>
              <select value={injurySeverity} onChange={(e) => setInjurySeverity(e.target.value as IncidentInjurySeverity | '')}>
                <option value="">{t('incident.optionNone')}</option>
                {INCIDENT_INJURY_SEVERITIES.map((x) => <option key={x} value={x}>{t(`incident.injurySeverities.${x}`)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t('incident.assessorLabel')}*</span>
              <input type="text" value={assessorId} maxLength={64} onChange={(e) => setAssessorId(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.assessmentDateLabel')}*</span>
              <input type="date" value={assessmentDate} onChange={(e) => setAssessmentDate(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.followUpLabel')}</span>
              <textarea value={followUp} maxLength={2000} onChange={(e) => setFollowUp(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.followUpDateLabel')}</span>
              <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.rootCauseLabel')}</span>
              <textarea value={rootCauseAnalysis} maxLength={2000} onChange={(e) => setRootCauseAnalysis(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.improvementLabel')}</span>
              <textarea value={improvement} maxLength={2000} onChange={(e) => setImprovement(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('incident.supervisorLabel')}</span>
              <input type="text" value={supervisorId} maxLength={64} onChange={(e) => setSupervisorId(e.target.value)} />
            </label>
          </div>
        )}

        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('incident.adding') : t('incident.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('incident.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('incident.failed')}</p>}
      </section>

      <section className="card" aria-label={t('incident.listTitle')}>
        <h2>{t('incident.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('incident.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('incident.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('incident.colType')}</th><th>{t('incident.colSeverity')}</th><th>{t('incident.colWhere')}</th><th>{t('incident.colNarrative')}</th><th>{t('incident.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.severity === 'severe' ? 'urgent' : ''}>
                  <td>{r.incidentType ? typeLabel(r.incidentType) : ''}</td>
                  <td>{r.severity ? sevLabel(r.severity) : ''}</td>
                  <td>{r.where ? locLabel(r.where) : ''}</td>
                  <td>{r.narrative}</td>
                  <td>{formatWhen(r.effectiveDateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
