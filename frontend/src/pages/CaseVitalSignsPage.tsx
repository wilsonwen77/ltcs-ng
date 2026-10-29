import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createVitalSign,
  listVitalSigns,
  trendByType,
  VITAL_TYPES,
  VITAL_TYPE_KEYS,
  type TrendPoint,
  type VitalRow,
  type VitalType,
} from '../api/vitalSign';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** 輕量 SVG 折線（無第三方套件）。單值不畫線、畫一點。 */
function TrendChart({ points }: { points: TrendPoint[] }) {
  const W = 280;
  const H = 60;
  const PAD = 6;
  const vals = points.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const n = points.length;
  const x = (i: number) => (n === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (n - 1));
  const y = (v: number) => H - PAD - ((v - min) / span) * (H - 2 * PAD);
  const coords = points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`);
  return (
    <svg className="trend-chart" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" preserveAspectRatio="none">
      {n > 1 && <polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={coords.join(' ')} />}
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r="2" fill="currentColor" />)}
    </svg>
  );
}

export default function CaseVitalSignsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [type, setType] = useState<VitalType>('temperature');
  const [value, setValue] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<VitalRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listVitalSigns(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const num = Number(value);
  const canSubmit = value.trim() !== '' && Number.isFinite(num);

  async function onSubmit() {
    if (submit.kind === 'busy' || !canSubmit) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createVitalSign({ patientId, type, value: num });
      setSubmit({ kind: 'ok', id: created.id });
      setValue('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const typeLabel = (k: VitalType) => t(`vitalSign.types.${k}`);

  const trends = useMemo(() => trendByType(rows), [rows]);
  const trendTypes = VITAL_TYPE_KEYS.filter((k) => (trends.get(k)?.length ?? 0) >= 2);

  return (
    <div className="intake-page vital-signs-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('vitalSign.title')}</h1></header>
      <p className="muted">{t('vitalSign.intro')}</p>

      <section className="card" aria-label={t('vitalSign.add')}>
        <label className="field">
          <span>{t('vitalSign.typeLabel')}</span>
          <select value={type} onChange={(e) => setType(e.target.value as VitalType)}>
            {VITAL_TYPE_KEYS.map((k) => <option key={k} value={k}>{typeLabel(k)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('vitalSign.valueLabel', { unit: VITAL_TYPES[type].unit })}</span>
          <input type="number" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('vitalSign.adding') : t('vitalSign.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('vitalSign.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('vitalSign.failed')}</p>}
      </section>

      <section className="card" aria-label={t('vitalSign.trendTitle')}>
        <h2>{t('vitalSign.trendTitle')}</h2>
        {trendTypes.length === 0 ? (
          <p className="muted">{t('vitalSign.trendEmpty')}</p>
        ) : (
          <ul className="trend-list">
            {trendTypes.map((k) => {
              const pts = trends.get(k)!;
              const latest = pts[pts.length - 1].value;
              const lo = Math.min(...pts.map((p) => p.value));
              const hi = Math.max(...pts.map((p) => p.value));
              return (
                <li key={k} className="trend-row">
                  <div className="trend-head">
                    <span className="trend-name">{typeLabel(k)}</span>
                    <span className="muted">{t('vitalSign.trendLatest', { value: latest, unit: VITAL_TYPES[k].unit })}</span>
                    <span className="muted">{t('vitalSign.trendRange', { lo, hi })}</span>
                  </div>
                  <TrendChart points={pts} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card" aria-label={t('vitalSign.listTitle')}>
        <h2>{t('vitalSign.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('vitalSign.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('vitalSign.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('vitalSign.colType')}</th><th>{t('vitalSign.colValue')}</th><th>{t('vitalSign.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.type ? typeLabel(r.type) : ''}</td>
                  <td>{r.value != null ? `${r.value} ${r.unit}` : ''}</td>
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
