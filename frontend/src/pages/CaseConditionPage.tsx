import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  CONDITION_CATEGORIES,
  CONDITION_SEVERITIES,
  createCondition,
  listConditions,
  type ConditionCategory,
  type ConditionRow,
  type ConditionSeverity,
} from '../api/condition';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function CaseConditionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [problem, setProblem] = useState('');
  const [category, setCategory] = useState<ConditionCategory>('problem-list-item');
  const [severity, setSeverity] = useState<ConditionSeverity | ''>('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<ConditionRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listConditions(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy' || problem.trim() === '') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createCondition({ patientId, problem, category, severity: severity || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setProblem(''); setSeverity('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const catLabel = (c: ConditionCategory) => t(`condition.categories.${c}`);
  const sevLabel = (s: ConditionSeverity) => t(`condition.severities.${s}`);

  return (
    <div className="intake-page condition-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('condition.title')}</h1></header>
      <p className="muted">{t('condition.intro')}</p>

      <section className="card" aria-label={t('condition.add')}>
        <label className="field">
          <span>{t('condition.problemLabel')}</span>
          <input value={problem} maxLength={200} onChange={(e) => setProblem(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('condition.categoryLabel')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as ConditionCategory)}>
            {CONDITION_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('condition.severityLabel')}</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as ConditionSeverity | '')}>
            <option value="">{t('condition.severityNone')}</option>
            {CONDITION_SEVERITIES.map((s) => <option key={s} value={s}>{sevLabel(s)}</option>)}
          </select>
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || problem.trim() === ''} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('condition.adding') : t('condition.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('condition.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('condition.failed')}</p>}
      </section>

      <section className="card" aria-label={t('condition.listTitle')}>
        <h2>{t('condition.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('condition.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('condition.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('condition.colProblem')}</th><th>{t('condition.colCategory')}</th><th>{t('condition.colSeverity')}</th><th>{t('condition.colOnset')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.severity === 'severe' ? 'urgent' : ''}>
                  <td>{r.problem}</td>
                  <td>{r.category ? catLabel(r.category) : ''}</td>
                  <td>{r.severity ? sevLabel(r.severity) : t('common.dash')}</td>
                  <td>{formatDate(r.onsetDateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
