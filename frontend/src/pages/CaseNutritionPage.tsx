import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createNutritionOrder,
  listNutritionOrders,
  DIET_TYPES,
  type DietType,
  type NutritionRow,
} from '../api/nutritionOrder';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseNutritionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [dietType, setDietType] = useState<DietType>('regular');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<NutritionRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listNutritionOrders(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createNutritionOrder({ patientId, dietType, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const dietLabel = (d: DietType) => t(`nutrition.diets.${d}`);

  return (
    <div className="intake-page nutrition-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('nutrition.title')}</h1></header>
      <p className="muted">{t('nutrition.intro')}</p>

      <section className="card" aria-label={t('nutrition.add')}>
        <label className="field">
          <span>{t('nutrition.dietLabel')}</span>
          <select value={dietType} onChange={(e) => setDietType(e.target.value as DietType)}>
            {DIET_TYPES.map((d) => <option key={d} value={d}>{dietLabel(d)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('nutrition.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('nutrition.adding') : t('nutrition.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('nutrition.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('nutrition.failed')}</p>}
      </section>

      <section className="card" aria-label={t('nutrition.listTitle')}>
        <h2>{t('nutrition.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('nutrition.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('nutrition.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('nutrition.colDiet')}</th><th>{t('nutrition.colNote')}</th><th>{t('nutrition.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.dietType ? dietLabel(r.dietType) : ''}</td>
                  <td>{r.note}</td>
                  <td>{formatWhen(r.dateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
