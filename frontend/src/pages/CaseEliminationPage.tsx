import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createElimination,
  listEliminations,
  traitsFor,
  ELIMINATION_KINDS,
  CONTINENCE_STATES,
  type ContinenceState,
  type EliminationKind,
  type EliminationRow,
  type EliminationTrait,
} from '../api/elimination';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CaseEliminationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [kind, setKind] = useState<EliminationKind>('bowel');
  const [trait, setTrait] = useState<EliminationTrait>('stool-normal');
  const [continence, setContinence] = useState<ContinenceState>('continent');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<EliminationRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listEliminations(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  // 切換種類時，性狀重設為該種類第一個合法值（避免種類×性狀不一致被後端擋）。
  function onKindChange(next: EliminationKind) {
    setKind(next);
    setTrait(traitsFor(next)[0]);
  }

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createElimination({ patientId, kind, trait, continence, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const kindLabel = (k: EliminationKind) => t(`elimination.kinds.${k}`);
  const traitLabel = (tr: EliminationTrait) => t(`elimination.traits.${tr}`);
  const contLabel = (c: ContinenceState) => t(`elimination.continence.${c}`);
  const abnormal = (r: EliminationRow) =>
    r.continence === 'incontinent'
    || r.trait === 'stool-hard' || r.trait === 'stool-watery'
    || r.trait === 'urine-blood' || r.trait === 'urine-scant';

  return (
    <div className="intake-page elimination-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('elimination.title')}</h1></header>
      <p className="muted">{t('elimination.intro')}</p>

      <section className="card" aria-label={t('elimination.add')}>
        <label className="field">
          <span>{t('elimination.kindLabel')}</span>
          <select value={kind} onChange={(e) => onKindChange(e.target.value as EliminationKind)}>
            {ELIMINATION_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('elimination.traitLabel')}</span>
          <select value={trait} onChange={(e) => setTrait(e.target.value as EliminationTrait)}>
            {traitsFor(kind).map((tr) => <option key={tr} value={tr}>{traitLabel(tr)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('elimination.continenceLabel')}</span>
          <select value={continence} onChange={(e) => setContinence(e.target.value as ContinenceState)}>
            {CONTINENCE_STATES.map((c) => <option key={c} value={c}>{contLabel(c)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('elimination.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('elimination.adding') : t('elimination.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('elimination.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('elimination.failed')}</p>}
      </section>

      <section className="card" aria-label={t('elimination.listTitle')}>
        <h2>{t('elimination.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('elimination.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('elimination.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('elimination.colKind')}</th><th>{t('elimination.colTrait')}</th><th>{t('elimination.colContinence')}</th><th>{t('elimination.colNote')}</th><th>{t('elimination.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={abnormal(r) ? 'urgent' : ''}>
                  <td>{r.kind ? kindLabel(r.kind) : ''}</td>
                  <td>{r.trait ? traitLabel(r.trait) : ''}</td>
                  <td>{r.continence ? contLabel(r.continence) : ''}</td>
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
