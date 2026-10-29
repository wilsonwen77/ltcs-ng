import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { createChargeItem, listChargeItems, type ChargeItemRow } from '../api/chargeItem';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

export default function CaseChargeItemPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [benefitCode, setBenefitCode] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<ChargeItemRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listChargeItems(patientId)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  if (!valid) return <Navigate to="/cases" replace />;

  const qn = Number(quantity);
  const canSubmit = /^[A-Za-z0-9]{1,16}$/.test(benefitCode.trim()) && description.trim() !== ''
    && Number.isInteger(qn) && qn >= 1 && qn <= 999;

  async function onSubmit() {
    if (submit.kind === 'busy' || !canSubmit) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createChargeItem({ patientId, benefitCode: benefitCode.trim(), description: description.trim(), quantity: qn });
      setSubmit({ kind: 'ok', id: created.id });
      setBenefitCode(''); setDescription(''); setQuantity('1');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  return (
    <div className="intake-page charge-item-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head"><h1>{t('chargeItem.title')}</h1></header>
      <p className="muted">{t('chargeItem.intro')}</p>
      <div className="allergy-banner" role="note">
        <strong>{t('chargeItem.redlineTitle')}</strong>
        <span>{t('chargeItem.redlineNote')}</span>
      </div>

      <section className="card" aria-label={t('chargeItem.add')}>
        <label className="field">
          <span>{t('chargeItem.codeLabel')}</span>
          <input value={benefitCode} maxLength={16} placeholder={t('chargeItem.codePlaceholder')} onChange={(e) => setBenefitCode(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('chargeItem.descLabel')}</span>
          <input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('chargeItem.qtyLabel')}</span>
          <input type="number" min={1} max={999} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !canSubmit} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('chargeItem.adding') : t('chargeItem.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('chargeItem.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('chargeItem.failed')}</p>}
      </section>

      <section className="card" aria-label={t('chargeItem.listTitle')}>
        <h2>{t('chargeItem.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('chargeItem.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('chargeItem.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('chargeItem.colCode')}</th><th>{t('chargeItem.colDesc')}</th><th>{t('chargeItem.colQty')}</th><th>{t('chargeItem.colDate')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.benefitCode}</td>
                  <td>{r.description}</td>
                  <td>{r.quantity ?? ''}</td>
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
