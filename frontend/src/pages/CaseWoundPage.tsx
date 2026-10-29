import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createWound,
  listWounds,
  WOUND_SITES,
  WOUND_STAGES,
  type WoundRow,
  type WoundSite,
  type WoundStage,
} from '../api/wound';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function CaseWoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [site, setSite] = useState<WoundSite>('sacrum');
  const [stage, setStage] = useState<WoundStage>('stage-1');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<WoundRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listWounds(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createWound({ patientId, site, stage, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const siteLabel = (s: WoundSite) => t(`wound.sites.${s}`);
  const stageLabel = (s: WoundStage) => t(`wound.stages.${s}`);
  const isSevere = (s: WoundStage | null) => s === 'stage-3' || s === 'stage-4' || s === 'unstageable' || s === 'deep-tissue-injury';

  return (
    <div className="intake-page wound-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('wound.title')}</h1></header>
      <p className="muted">{t('wound.intro')}</p>

      <section className="card" aria-label={t('wound.add')}>
        <label className="field">
          <span>{t('wound.siteLabel')}</span>
          <select value={site} onChange={(e) => setSite(e.target.value as WoundSite)}>
            {WOUND_SITES.map((s) => <option key={s} value={s}>{siteLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('wound.stageLabel')}</span>
          <select value={stage} onChange={(e) => setStage(e.target.value as WoundStage)}>
            {WOUND_STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('wound.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('wound.adding') : t('wound.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('wound.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('wound.failed')}</p>}
      </section>

      <section className="card" aria-label={t('wound.listTitle')}>
        <h2>{t('wound.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('wound.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('wound.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('wound.colSite')}</th><th>{t('wound.colStage')}</th><th>{t('wound.colNote')}</th><th>{t('wound.colDate')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={isSevere(r.stage) ? 'urgent' : ''}>
                  <td>{r.site ? siteLabel(r.site) : ''}</td>
                  <td>{r.stage ? stageLabel(r.stage) : ''}</td>
                  <td>{r.note}</td>
                  <td>{formatDate(r.effectiveDateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
