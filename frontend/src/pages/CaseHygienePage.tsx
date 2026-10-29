import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createHygiene,
  listHygienes,
  HYGIENE_TYPES,
  SKIN_OBSERVATIONS,
  type HygieneRow,
  type HygieneType,
  type SkinObservation,
} from '../api/hygiene';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseHygienePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [hygieneType, setHygieneType] = useState<HygieneType>('bed-bath');
  const [skinObservation, setSkinObservation] = useState<SkinObservation>('normal');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<HygieneRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listHygienes(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createHygiene({ patientId, hygieneType, skinObservation, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (h: HygieneType) => t(`hygiene.types.${h}`);
  const skinLabel = (s: SkinObservation) => t(`hygiene.skinObs.${s}`);
  const skinUrgent = (s: SkinObservation | null) => s === 'redness' || s === 'wound' || s === 'rash';

  return (
    <div className="intake-page hygiene-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('hygiene.title')}</h1></header>
      <p className="muted">{t('hygiene.intro')}</p>

      <section className="card" aria-label={t('hygiene.add')}>
        <label className="field">
          <span>{t('hygiene.typeLabel')}</span>
          <select value={hygieneType} onChange={(e) => setHygieneType(e.target.value as HygieneType)}>
            {HYGIENE_TYPES.map((h) => <option key={h} value={h}>{typeLabel(h)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('hygiene.skinLabel')}</span>
          <select value={skinObservation} onChange={(e) => setSkinObservation(e.target.value as SkinObservation)}>
            {SKIN_OBSERVATIONS.map((s) => <option key={s} value={s}>{skinLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('hygiene.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('hygiene.adding') : t('hygiene.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('hygiene.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('hygiene.failed')}</p>}
      </section>

      <section className="card" aria-label={t('hygiene.listTitle')}>
        <h2>{t('hygiene.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('hygiene.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('hygiene.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('hygiene.colType')}</th><th>{t('hygiene.colSkin')}</th><th>{t('hygiene.colNote')}</th><th>{t('hygiene.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={skinUrgent(r.skinObservation) ? 'urgent' : ''}>
                  <td>{r.hygieneType ? typeLabel(r.hygieneType) : ''}</td>
                  <td>{r.skinObservation ? skinLabel(r.skinObservation) : ''}</td>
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
