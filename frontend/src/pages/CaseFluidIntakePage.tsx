import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createFluidIntake,
  listFluidIntakes,
  sumVolume,
  FLUID_ROUTES,
  FLUID_VOLUME_MAX_ML,
  type FluidIntakeRow,
  type FluidRoute,
} from '../api/fluidIntake';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseFluidIntakePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [volume, setVolume] = useState('250');
  const [route, setRoute] = useState<FluidRoute>('oral');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<FluidIntakeRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listFluidIntakes(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const volumeNum = Number(volume);
  const volumeValid = Number.isInteger(volumeNum) && volumeNum >= 1 && volumeNum <= FLUID_VOLUME_MAX_ML;

  async function onSubmit() {
    if (submit.kind === 'busy' || !volumeValid) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createFluidIntake({ patientId, volumeMl: volumeNum, route, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const routeLabel = (r: FluidRoute) => t(`fluidIntake.routes.${r}`);
  const total = sumVolume(rows);

  return (
    <div className="intake-page fluid-intake-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('fluidIntake.title')}</h1></header>
      <p className="muted">{t('fluidIntake.intro')}</p>

      {rows.length > 0 && (
        <div className="stat-grid">
          <div className={`stat-card${total < 1000 ? ' is-warn' : ' is-ok'}`}>
            <span className="stat-label">{t('fluidIntake.statTotal')}</span>
            <span className="stat-value">{total}<span className="unit">mL</span></span>
            <span className="stat-sub">{total < 1000 ? t('fluidIntake.statLow') : t('fluidIntake.statOk')}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">{t('fluidIntake.statCount')}</span>
            <span className="stat-value">{rows.length}<span className="unit">{t('fluidIntake.statTimes')}</span></span>
          </div>
        </div>
      )}

      <section className="card" aria-label={t('fluidIntake.add')}>
        <label className="field">
          <span>{t('fluidIntake.volumeLabel')}</span>
          <input type="number" min={1} max={FLUID_VOLUME_MAX_ML} step={1} value={volume}
            onChange={(e) => setVolume(e.target.value)} />
        </label>
        {!volumeValid && volume !== '' && <p className="muted">{t('fluidIntake.volumeHint', { max: FLUID_VOLUME_MAX_ML })}</p>}
        <label className="field">
          <span>{t('fluidIntake.routeLabel')}</span>
          <select value={route} onChange={(e) => setRoute(e.target.value as FluidRoute)}>
            {FLUID_ROUTES.map((r) => <option key={r} value={r}>{routeLabel(r)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('fluidIntake.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !volumeValid} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('fluidIntake.adding') : t('fluidIntake.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('fluidIntake.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('fluidIntake.failed')}</p>}
      </section>

      <section className="card" aria-label={t('fluidIntake.listTitle')}>
        <div className="list-head">
          <h2>{t('fluidIntake.listTitle')}</h2>
          {rows.length > 0 && <span className="status-pill">{t('fluidIntake.total', { ml: total })}</span>}
        </div>
        {loadErr ? (
          <p className="alert" role="alert">{t('fluidIntake.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('fluidIntake.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('fluidIntake.colVolume')}</th><th>{t('fluidIntake.colRoute')}</th><th>{t('fluidIntake.colNote')}</th><th>{t('fluidIntake.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.volumeMl != null ? `${r.volumeMl} mL` : ''}</td>
                  <td>{r.route ? routeLabel(r.route) : ''}</td>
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
