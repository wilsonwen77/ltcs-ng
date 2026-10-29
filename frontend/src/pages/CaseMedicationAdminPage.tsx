import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  administer,
  listActiveOrders,
  listAdministrations,
  type ActiveOrder,
  type AdministrationRow,
} from '../api/medicationAdministration';
import { listAllergies, medicationAllergyNames } from '../api/allergy';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string; given: boolean } | { kind: 'err' };

export default function CaseMedicationAdminPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  const [orders, setOrders] = useState<ActiveOrder[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [log, setLog] = useState<AdministrationRow[]>([]);
  const [logErr, setLogErr] = useState(false);
  const [drugAllergies, setDrugAllergies] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<ActiveOrder | null>(null);
  const [dose, setDose] = useState('');
  const [route, setRoute] = useState('');
  const [reason, setReason] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    setLogErr(false);
    listActiveOrders(patientId)
      .then((list) => { if (live) setOrders(list); })
      .catch(() => { if (live) { setOrders([]); setLoadErr(true); } });
    listAdministrations(patientId)
      .then((rows) => { if (live) setLog(rows); })
      .catch(() => { if (live) { setLog([]); setLogErr(true); } });
    listAllergies(patientId)
      .then((rows) => { if (live) setDrugAllergies(medicationAllergyNames(rows)); })
      .catch(() => { if (live) setDrugAllergies([]); });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  const drugNameByCode = new Map(orders.map((o) => [o.nhiCode, o.drugDisplay]));

  if (!valid) return <Navigate to="/cases" replace />;

  async function send(given: boolean) {
    if (!selected || submit.kind === 'busy') return;
    setSubmit({ kind: 'busy' });
    try {
      const r = await administer({
        patientId,
        order: selected,
        status: given ? 'completed' : 'not-done',
        ...(given ? { dose, route } : { notGivenReason: reason }),
      });
      setSubmit({ kind: 'ok', id: r.id, given });
      setSelected(null); setDose(''); setRoute(''); setReason('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  return (
    <div className="intake-page medication-admin-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('medicationAdmin.title')}</h1></header>
      <p className="muted">{t('medicationAdmin.intro')}</p>

      {drugAllergies.length > 0 && (
        <div className="allergy-banner" role="alert">
          <strong>{t('medicationAdmin.allergyWarn')}</strong>
          <span>{drugAllergies.join('、')}</span>
        </div>
      )}

      <section className="card" aria-label={t('medicationAdmin.ordersTitle')}>
        <h2>{t('medicationAdmin.ordersTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('medicationAdmin.loadErr')}</p>
        ) : orders.length === 0 ? (
          <p className="muted">{t('medicationAdmin.ordersEmpty')}</p>
        ) : (
          <ul className="order-list">
            {orders.map((o) => (
              <li key={o.requestId} className="order-item">
                <span className="order-drug">{o.drugDisplay}</span>
                <span className="muted order-code">{o.nhiCode}</span>
                {o.dosageText && <span className="muted">{t('medicationAdmin.orderDosage', { text: o.dosageText })}</span>}
                <button type="button" className="btn-text" onClick={() => { setSelected(o); setSubmit({ kind: 'idle' }); }}>
                  {t('medicationAdmin.pick')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected && (
        <section className="card" aria-live="polite" aria-label={t('medicationAdmin.fiveRights')}>
          <h2>{t('medicationAdmin.selected', { drug: selected.drugDisplay })}</h2>
          <h3 className="med-detail-sub">{t('medicationAdmin.fiveRights')}</h3>
          <p>{t('medicationAdmin.rightPatientNote')}</p>
          <p><strong>{t('medicationAdmin.rightDrug')}</strong>：{selected.drugDisplay}（{selected.nhiCode}）</p>
          {selected.dosageText && <p className="muted">{t('medicationAdmin.orderDosage', { text: selected.dosageText })}</p>}
          <label className="field">
            <span>{t('medicationAdmin.doseLabel')}</span>
            <input value={dose} maxLength={200} onChange={(e) => setDose(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('medicationAdmin.routeLabel')}</span>
            <input value={route} maxLength={100} onChange={(e) => setRoute(e.target.value)} />
          </label>
          <div className="med-order-actions">
            <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={() => send(true)}>
              {submit.kind === 'busy' ? t('medicationAdmin.submitting') : t('medicationAdmin.markGiven')}
            </button>
          </div>
          <label className="field">
            <span>{t('medicationAdmin.notGivenReasonLabel')}</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="button" className="btn-text" disabled={submit.kind === 'busy' || reason.trim() === ''} onClick={() => send(false)}>
            {t('medicationAdmin.markNotGiven')}
          </button>
        </section>
      )}

      {submit.kind === 'ok' && (
        <p role="status">{t(submit.given ? 'medicationAdmin.givenOk' : 'medicationAdmin.notGivenOk', { id: submit.id })}</p>
      )}
      {submit.kind === 'err' && <p className="alert" role="alert">{t('medicationAdmin.failed')}</p>}

      <section className="card" aria-label={t('medicationAdmin.logTitle')}>
        <h2>{t('medicationAdmin.logTitle')}</h2>
        {logErr ? (
          <p className="alert" role="alert">{t('medicationAdmin.logErr')}</p>
        ) : log.length === 0 ? (
          <p className="muted">{t('medicationAdmin.logEmpty')}</p>
        ) : (
          <ul className="admin-log">
            {log.map((row) => (
              <li key={row.id} className={`admin-log-item ${row.status === 'not-done' ? 'not-given' : 'given'}`}>
                <span className={`status-pill ${row.status === 'not-done' ? 'not-given' : 'given'}`}>
                  {t(row.status === 'not-done' ? 'medicationAdmin.statusNotGiven' : 'medicationAdmin.statusGiven')}
                </span>
                <span className="admin-log-drug">{drugNameByCode.get(row.nhiCode) ?? row.nhiCode}</span>
                {row.effectiveDateTime && <span className="muted">{formatWhen(row.effectiveDateTime)}</span>}
                {row.dose && <span className="muted">{t('medicationAdmin.logDose', { dose: row.dose })}</span>}
                {row.route && <span className="muted">{t('medicationAdmin.logRoute', { route: row.route })}</span>}
                {row.status === 'not-done' && row.notGivenReason && (
                  <span className="muted">{t('medicationAdmin.logReason', { reason: row.notGivenReason })}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
