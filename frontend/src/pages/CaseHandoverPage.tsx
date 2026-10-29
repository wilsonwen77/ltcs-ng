import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createHandover,
  listHandovers,
  SHIFTS,
  type HandoverRow,
  type Shift,
} from '../api/handover';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseHandoverPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [shift, setShift] = useState<Shift>('day');
  const [note, setNote] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<HandoverRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listHandovers(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy' || note.trim() === '') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createHandover({ patientId, shift, note, priority: urgent ? 'urgent' : 'routine' });
      setSubmit({ kind: 'ok', id: created.id });
      setNote(''); setUrgent(false);
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const shiftLabel = (s: Shift) => t(`handover.shifts.${s}`);

  return (
    <div className="intake-page handover-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('handover.title')}</h1></header>
      <p className="muted">{t('handover.intro')}</p>

      <section className="card" aria-label={t('handover.add')}>
        <label className="field">
          <span>{t('handover.shiftLabel')}</span>
          <select value={shift} onChange={(e) => setShift(e.target.value as Shift)}>
            {SHIFTS.map((s) => <option key={s} value={s}>{shiftLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('handover.noteLabel')}</span>
          <textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          <span>{t('handover.urgentLabel')}</span>
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || note.trim() === ''} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('handover.adding') : t('handover.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('handover.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('handover.failed')}</p>}
      </section>

      <section className="card" aria-label={t('handover.listTitle')}>
        <h2>{t('handover.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('handover.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('handover.listEmpty')}</p>
        ) : (
          <ul className="handover-list">
            {rows.map((r) => (
              <li key={r.id} className={`handover-item ${r.priority === 'urgent' ? 'urgent' : ''}`}>
                <span className="shift-pill">{r.shift ? shiftLabel(r.shift) : ''}</span>
                {r.priority === 'urgent' && <span className="status-pill urgent">{t('handover.urgentTag')}</span>}
                <span className="handover-note">{r.note}</span>
                {r.sent && <span className="muted">{formatWhen(r.sent)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
