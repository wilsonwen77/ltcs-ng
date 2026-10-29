import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createFall,
  listFalls,
  FALL_LOCATIONS,
  INJURY_LEVELS,
  type FallLocation,
  type FallRow,
  type InjuryLevel,
} from '../api/fall';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseFallPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [location, setLocation] = useState<FallLocation>('bedside');
  const [injuryLevel, setInjuryLevel] = useState<InjuryLevel>('none');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<FallRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listFalls(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createFall({ patientId, location, injuryLevel, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const locLabel = (l: FallLocation) => t(`fall.locations.${l}`);
  const injLabel = (i: InjuryLevel) => t(`fall.injuries.${i}`);

  return (
    <div className="intake-page fall-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('fall.title')}</h1></header>
      <p className="muted">{t('fall.intro')}</p>

      <section className="card" aria-label={t('fall.add')}>
        <label className="field">
          <span>{t('fall.locationLabel')}</span>
          <select value={location} onChange={(e) => setLocation(e.target.value as FallLocation)}>
            {FALL_LOCATIONS.map((l) => <option key={l} value={l}>{locLabel(l)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('fall.injuryLabel')}</span>
          <select value={injuryLevel} onChange={(e) => setInjuryLevel(e.target.value as InjuryLevel)}>
            {INJURY_LEVELS.map((i) => <option key={i} value={i}>{injLabel(i)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('fall.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('fall.adding') : t('fall.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('fall.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('fall.failed')}</p>}
      </section>

      <section className="card" aria-label={t('fall.listTitle')}>
        <h2>{t('fall.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('fall.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('fall.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('fall.colLocation')}</th><th>{t('fall.colInjury')}</th><th>{t('fall.colNote')}</th><th>{t('fall.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.injuryLevel === 'major' ? 'urgent' : ''}>
                  <td>{r.location ? locLabel(r.location) : ''}</td>
                  <td>{r.injuryLevel ? injLabel(r.injuryLevel) : ''}</td>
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
