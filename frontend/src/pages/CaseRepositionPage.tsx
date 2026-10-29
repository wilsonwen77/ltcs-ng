import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createReposition,
  listRepositions,
  POSITIONS,
  SKIN_CHECKS,
  type Position,
  type RepositionRow,
  type SkinCheck,
} from '../api/reposition';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseRepositionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [position, setPosition] = useState<Position>('supine');
  const [skinCheck, setSkinCheck] = useState<SkinCheck>('intact');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<RepositionRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listRepositions(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createReposition({ patientId, position, skinCheck, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const posLabel = (p: Position) => t(`reposition.positions.${p}`);
  const skinLabel = (s: SkinCheck) => t(`reposition.skinChecks.${s}`);
  const skinUrgent = (s: SkinCheck | null) => s === 'redness' || s === 'broken';

  return (
    <div className="intake-page reposition-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('reposition.title')}</h1></header>
      <p className="muted">{t('reposition.intro')}</p>

      <section className="card" aria-label={t('reposition.add')}>
        <label className="field">
          <span>{t('reposition.positionLabel')}</span>
          <select value={position} onChange={(e) => setPosition(e.target.value as Position)}>
            {POSITIONS.map((p) => <option key={p} value={p}>{posLabel(p)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('reposition.skinLabel')}</span>
          <select value={skinCheck} onChange={(e) => setSkinCheck(e.target.value as SkinCheck)}>
            {SKIN_CHECKS.map((s) => <option key={s} value={s}>{skinLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('reposition.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('reposition.adding') : t('reposition.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('reposition.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('reposition.failed')}</p>}
      </section>

      <section className="card" aria-label={t('reposition.listTitle')}>
        <h2>{t('reposition.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('reposition.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('reposition.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('reposition.colPosition')}</th><th>{t('reposition.colSkin')}</th><th>{t('reposition.colNote')}</th><th>{t('reposition.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={skinUrgent(r.skinCheck) ? 'urgent' : ''}>
                  <td>{r.position ? posLabel(r.position) : ''}</td>
                  <td>{r.skinCheck ? skinLabel(r.skinCheck) : ''}</td>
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
