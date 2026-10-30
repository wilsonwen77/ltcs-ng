import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createBedAssignment,
  listBedAssignments,
  BED_STATUSES,
  type BedStatus,
  type BedAssignmentRow,
} from '../api/bedAssignment';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseBedAssignmentPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [bedLabel, setBedLabel] = useState('');
  const [status, setStatus] = useState<BedStatus>('assigned');
  const [floor, setFloor] = useState('');
  const [room, setRoom] = useState('');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<BedAssignmentRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listBedAssignments(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    if (bedLabel.trim() === '') { setSubmit({ kind: 'err' }); return; }
    setSubmit({ kind: 'busy' });
    try {
      const created = await createBedAssignment({
        patientId,
        bedLabel: bedLabel.trim(),
        status,
        floor: floor.trim() || undefined,
        room: room.trim() || undefined,
        note: note.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setBedLabel('');
      setFloor('');
      setRoom('');
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const statusLabel = (s: BedStatus) => t(`bedAssignment.statuses.${s}`);

  return (
    <div className="intake-page bed-assignment-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('bedAssignment.title')}</h1></header>
      <p className="muted">{t('bedAssignment.intro')}</p>

      <section className="card" aria-label={t('bedAssignment.add')}>
        <label className="field">
          <span>{t('bedAssignment.bedLabel')}</span>
          <input value={bedLabel} maxLength={64} placeholder="3F-305-A" onChange={(e) => setBedLabel(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('bedAssignment.statusLabel')}</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as BedStatus)}>
            {BED_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('bedAssignment.floorLabel')}</span>
          <input value={floor} maxLength={64} onChange={(e) => setFloor(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('bedAssignment.roomLabel')}</span>
          <input value={room} maxLength={64} onChange={(e) => setRoom(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('bedAssignment.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('bedAssignment.adding') : t('bedAssignment.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('bedAssignment.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('bedAssignment.failed')}</p>}
      </section>

      <section className="card" aria-label={t('bedAssignment.listTitle')}>
        <h2>{t('bedAssignment.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('bedAssignment.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('bedAssignment.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('bedAssignment.colBed')}</th><th>{t('bedAssignment.colStatus')}</th><th>{t('bedAssignment.colFloor')}</th><th>{t('bedAssignment.colRoom')}</th><th>{t('bedAssignment.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === 'vacated' ? 'urgent' : ''}>
                  <td>{r.bedLabel}</td>
                  <td>{r.status ? statusLabel(r.status) : ''}</td>
                  <td>{r.floor}</td>
                  <td>{r.room}</td>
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
