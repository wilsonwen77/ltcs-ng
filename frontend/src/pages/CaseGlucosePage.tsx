import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createGlucose,
  listGlucoses,
  glucoseLevel,
  GLUCOSE_TIMINGS,
  GLUCOSE_MIN_MGDL,
  GLUCOSE_MAX_MGDL,
  type GlucoseRow,
  type GlucoseTiming,
} from '../api/glucose';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseGlucosePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [value, setValue] = useState('110');
  const [timing, setTiming] = useState<GlucoseTiming>('fasting');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<GlucoseRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listGlucoses(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const valueNum = Number(value);
  const valueValid = Number.isInteger(valueNum) && valueNum >= GLUCOSE_MIN_MGDL && valueNum <= GLUCOSE_MAX_MGDL;
  const latest = rows[0] ?? null;
  const latestLevel = glucoseLevel(latest?.valueMgdl ?? null);
  const levelClass = latestLevel === 'high' || latestLevel === 'low' ? ' is-danger' : latestLevel === 'normal' ? ' is-ok' : '';

  async function onSubmit() {
    if (submit.kind === 'busy' || !valueValid) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createGlucose({ patientId, valueMgdl: valueNum, timing, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const timingLabel = (tm: GlucoseTiming) => t(`glucose.timings.${tm}`);
  const levelLabel = (lv: 'low' | 'high' | 'normal' | null) => (lv ? t(`glucose.levels.${lv}`) : '');

  return (
    <div className="intake-page glucose-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('glucose.title')}</h1></header>
      <p className="muted">{t('glucose.intro')}</p>

      {latest && latest.valueMgdl != null && (
        <div className="stat-grid">
          <div className={`stat-card${levelClass}`}>
            <span className="stat-label">{t('glucose.statLatest')}</span>
            <span className="stat-value">{latest.valueMgdl}<span className="unit">mg/dL</span></span>
            <span className="stat-sub">{latest.timing ? timingLabel(latest.timing) : ''}{latestLevel && latestLevel !== 'normal' ? `・${levelLabel(latestLevel)}` : ''}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">{t('glucose.statCount')}</span>
            <span className="stat-value">{rows.length}<span className="unit">{t('glucose.statTimes')}</span></span>
          </div>
        </div>
      )}

      <section className="card" aria-label={t('glucose.add')}>
        <label className="field">
          <span>{t('glucose.valueLabel')}</span>
          <input type="number" min={GLUCOSE_MIN_MGDL} max={GLUCOSE_MAX_MGDL} step={1} value={value}
            onChange={(e) => setValue(e.target.value)} />
        </label>
        {!valueValid && value !== '' && <p className="muted">{t('glucose.valueHint', { min: GLUCOSE_MIN_MGDL, max: GLUCOSE_MAX_MGDL })}</p>}
        <label className="field">
          <span>{t('glucose.timingLabel')}</span>
          <select value={timing} onChange={(e) => setTiming(e.target.value as GlucoseTiming)}>
            {GLUCOSE_TIMINGS.map((tm) => <option key={tm} value={tm}>{timingLabel(tm)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('glucose.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !valueValid} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('glucose.adding') : t('glucose.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('glucose.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('glucose.failed')}</p>}
      </section>

      <section className="card" aria-label={t('glucose.listTitle')}>
        <h2>{t('glucose.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('glucose.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('glucose.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('glucose.colValue')}</th><th>{t('glucose.colTiming')}</th><th>{t('glucose.colNote')}</th><th>{t('glucose.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const lv = glucoseLevel(r.valueMgdl);
                return (
                  <tr key={r.id} className={lv === 'high' || lv === 'low' ? 'urgent' : ''}>
                    <td>{r.valueMgdl != null ? `${r.valueMgdl} mg/dL` : ''}{lv && lv !== 'normal' ? `（${levelLabel(lv)}）` : ''}</td>
                    <td>{r.timing ? timingLabel(r.timing) : ''}</td>
                    <td>{r.note}</td>
                    <td>{formatWhen(r.effectiveDateTime)}</td>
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
