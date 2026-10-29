import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createRestraint,
  listRestraints,
  RESTRAINT_TYPES,
  type RestraintRow,
  type RestraintType,
} from '../api/restraint';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseRestraintPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [restraintType, setRestraintType] = useState<RestraintType>('bed-rail');
  const [reason, setReason] = useState('');
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<RestraintRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listRestraints(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const canSubmit = reason.trim() !== '';

  async function onSubmit() {
    if (submit.kind === 'busy' || !canSubmit) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createRestraint({ patientId, restraintType, reason, familyConsent: consent, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setReason(''); setConsent(false); setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (r: RestraintType) => t(`restraint.types.${r}`);

  return (
    <div className="intake-page restraint-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('restraint.title')}</h1></header>
      <p className="muted">{t('restraint.intro')}</p>

      <section className="card" aria-label={t('restraint.add')}>
        <label className="field">
          <span>{t('restraint.typeLabel')}</span>
          <select value={restraintType} onChange={(e) => setRestraintType(e.target.value as RestraintType)}>
            {RESTRAINT_TYPES.map((r) => <option key={r} value={r}>{typeLabel(r)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('restraint.reasonLabel')}</span>
          <textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{t('restraint.consentLabel')}</span>
        </label>
        <label className="field">
          <span>{t('restraint.noteLabel')}</span>
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('restraint.adding') : t('restraint.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('restraint.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('restraint.failed')}</p>}
      </section>

      <section className="card" aria-label={t('restraint.listTitle')}>
        <h2>{t('restraint.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('restraint.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('restraint.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('restraint.colType')}</th><th>{t('restraint.colConsent')}</th><th>{t('restraint.colNote')}</th><th>{t('restraint.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.familyConsent === false ? 'urgent' : ''}>
                  <td>{r.restraintType ? typeLabel(r.restraintType) : ''}</td>
                  <td>{r.familyConsent === null ? '' : t(r.familyConsent ? 'restraint.consented' : 'restraint.notConsented')}</td>
                  <td>{r.note}</td>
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
