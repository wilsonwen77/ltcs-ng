import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createImmunization,
  listImmunizations,
  type ImmunizationRow,
} from '../api/immunization';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function CaseImmunizationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [vaccine, setVaccine] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [notGiven, setNotGiven] = useState(false);
  const [reason, setReason] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<ImmunizationRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listImmunizations(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const canSubmit = vaccine.trim() !== '' && (!notGiven || reason.trim() !== '');

  async function onSubmit() {
    if (submit.kind === 'busy' || !canSubmit) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createImmunization({
        patientId, vaccine,
        status: notGiven ? 'not-done' : 'completed',
        lotNumber: lotNumber.trim() || undefined,
        notDoneReason: notGiven ? reason : undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setVaccine(''); setLotNumber(''); setNotGiven(false); setReason('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  return (
    <div className="intake-page immunization-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('immunization.title')}</h1></header>
      <p className="muted">{t('immunization.intro')}</p>

      <section className="card" aria-label={t('immunization.add')}>
        <label className="field">
          <span>{t('immunization.vaccineLabel')}</span>
          <input value={vaccine} maxLength={200} onChange={(e) => setVaccine(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('immunization.lotLabel')}</span>
          <input value={lotNumber} maxLength={100} onChange={(e) => setLotNumber(e.target.value)} />
        </label>
        <label className="field checkbox">
          <input type="checkbox" checked={notGiven} onChange={(e) => setNotGiven(e.target.checked)} />
          <span>{t('immunization.notGivenLabel')}</span>
        </label>
        {notGiven && (
          <label className="field">
            <span>{t('immunization.reasonLabel')}</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('immunization.adding') : t('immunization.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('immunization.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('immunization.failed')}</p>}
      </section>

      <section className="card" aria-label={t('immunization.listTitle')}>
        <h2>{t('immunization.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('immunization.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('immunization.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('immunization.colVaccine')}</th><th>{t('immunization.colStatus')}</th><th>{t('immunization.colLot')}</th><th>{t('immunization.colDate')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === 'not-done' ? 'urgent' : ''}>
                  <td>{r.vaccine}</td>
                  <td>{t(r.status === 'not-done' ? 'immunization.statusNotGiven' : 'immunization.statusGiven')}{r.status === 'not-done' && r.notDoneReason ? `（${r.notDoneReason}）` : ''}</td>
                  <td>{r.lotNumber}</td>
                  <td>{formatDate(r.occurrenceDateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
