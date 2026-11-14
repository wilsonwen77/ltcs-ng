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
  type IncidentBodySite,
  type IncidentLocation,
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
      const created = await createIncident({
        patientId, incidentType, severity,
        where: where || undefined,
        bodySite: bodySite || undefined,
        narrative: narrative.trim() || undefined,
        actionTaken: actionTaken.trim() || undefined,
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
