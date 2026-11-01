import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  activityOf,
  createServiceRecord,
  listServiceRecords,
  SERVICE_ACTIVITIES,
  type ProcedureResource,
  type ServiceActivity,
} from '../api/serviceRecord';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

export default function CaseServiceRecordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [activity, setActivity] = useState<ServiceActivity>('bathing');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<ProcedureResource[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listServiceRecords(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createServiceRecord({ patientId, activity, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: String(created.id) });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const actLabel = (a: ServiceActivity) => t(`serviceRecord.activities.${a}`);

  return (
    <div className="intake-page service-record-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('serviceRecord.title')}</h1></header>
      <p className="muted">{t('serviceRecord.intro')}</p>

      <section className="card" aria-label={t('serviceRecord.add')}>
        <label className="field">
          <span>{t('serviceRecord.activityLabel')}</span>
          <select value={activity} onChange={(e) => setActivity(e.target.value as ServiceActivity)}>
            {SERVICE_ACTIVITIES.map((a) => <option key={a} value={a}>{actLabel(a)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('serviceRecord.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('serviceRecord.adding') : t('serviceRecord.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('serviceRecord.added', { id: submit.id })}</p>}
        {submit.kind === 'ok' && (
          <button
            type="button"
            className="btn-text"
            onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}/handovers`, { state: { serviceRecordCompleted: true } })}
          >
            {t('serviceRecord.nextHandover')}
          </button>
        )}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('serviceRecord.failed')}</p>}
      </section>

      <section className="card" aria-label={t('serviceRecord.listTitle')}>
        <h2>{t('serviceRecord.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('serviceRecord.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('serviceRecord.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('serviceRecord.colActivity')}</th><th>{t('serviceRecord.colTime')}</th><th>{t('serviceRecord.colNote')}</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const a = activityOf(r);
                return (
                  <tr key={String(r.id)}>
                    <td>{a ? actLabel(a) : ''}</td>
                    <td>{String(r.performedDateTime ?? '')}</td>
                    <td>{String(r.note?.[0]?.text ?? '')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
