import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  ALLERGY_CATEGORIES,
  createAllergy,
  listAllergies,
  type AllergyCategory,
  type AllergyRow,
} from '../api/allergy';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

export default function CaseAllergyPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [substance, setSubstance] = useState('');
  const [category, setCategory] = useState<AllergyCategory>('medication');
  const [high, setHigh] = useState(false);
  const [reaction, setReaction] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<AllergyRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listAllergies(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy' || substance.trim() === '') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createAllergy({ patientId, substance, category, criticality: high ? 'high' : 'low', reaction: reaction.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setSubstance(''); setReaction(''); setHigh(false);
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const catLabel = (c: AllergyCategory) => t(`allergy.categories.${c}`);

  return (
    <div className="intake-page allergy-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('allergy.title')}</h1></header>
      <p className="muted">{t('allergy.intro')}</p>

      <section className="card" aria-label={t('allergy.add')}>
        <label className="field">
          <span>{t('allergy.substanceLabel')}</span>
          <input value={substance} maxLength={200} onChange={(e) => setSubstance(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('allergy.categoryLabel')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as AllergyCategory)}>
            {ALLERGY_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={high} onChange={(e) => setHigh(e.target.checked)} />
          <span>{t('allergy.highLabel')}</span>
        </label>
        <label className="field">
          <span>{t('allergy.reactionLabel')}</span>
          <input value={reaction} maxLength={1000} onChange={(e) => setReaction(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || substance.trim() === ''} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('allergy.adding') : t('allergy.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('allergy.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('allergy.failed')}</p>}
      </section>

      <section className="card" aria-label={t('allergy.listTitle')}>
        <h2>{t('allergy.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('allergy.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('allergy.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('allergy.colSubstance')}</th><th>{t('allergy.colCategory')}</th><th>{t('allergy.colCriticality')}</th><th>{t('allergy.colReaction')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.criticality === 'high' ? 'urgent' : ''}>
                  <td>{r.substance}</td>
                  <td>{r.category ? catLabel(r.category) : ''}</td>
                  <td>{t(`allergy.criticalities.${r.criticality}`)}</td>
                  <td>{r.reaction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
