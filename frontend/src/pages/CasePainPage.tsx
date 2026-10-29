import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { createPain, listPains, PAIN_SITES, type PainRow, type PainSite } from '../api/pain';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function CasePainPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [score, setScore] = useState('0');
  const [site, setSite] = useState<PainSite>('unspecified');
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<PainRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listPains(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const sc = Number(score);
  const canSubmit = Number.isInteger(sc) && sc >= 0 && sc <= 10;

  async function onSubmit() {
    if (submit.kind === 'busy' || !canSubmit) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createPain({ patientId, score: sc, site, note: note.trim() || undefined });
      setSubmit({ kind: 'ok', id: created.id });
      setScore('0'); setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const siteLabel = (s: PainSite) => t(`pain.sites.${s}`);
  const isSevere = (n: number | null) => n != null && n >= 7;

  return (
    <div className="intake-page pain-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('pain.title')}</h1></header>
      <p className="muted">{t('pain.intro')}</p>

      <section className="card" aria-label={t('pain.add')}>
        <label className="field">
          <span>{t('pain.scoreLabel')}</span>
          <input type="number" min={0} max={10} value={score} onChange={(e) => setScore(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('pain.siteLabel')}</span>
          <select value={site} onChange={(e) => setSite(e.target.value as PainSite)}>
            {PAIN_SITES.map((s) => <option key={s} value={s}>{siteLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('pain.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('pain.adding') : t('pain.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('pain.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('pain.failed')}</p>}
      </section>

      <section className="card" aria-label={t('pain.listTitle')}>
        <h2>{t('pain.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('pain.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('pain.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('pain.colScore')}</th><th>{t('pain.colSite')}</th><th>{t('pain.colNote')}</th><th>{t('pain.colTime')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={isSevere(r.score) ? 'urgent' : ''}>
                  <td>{r.score != null ? `${r.score}/10` : ''}</td>
                  <td>{r.site ? siteLabel(r.site) : ''}</td>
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
