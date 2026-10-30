import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createInventory,
  listInventory,
  INVENTORY_CATEGORIES,
  type InventoryCategory,
  type InventoryRow,
} from '../api/inventory';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

export default function InventoryPage() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<InventoryCategory>('medical-supply');
  const [quantity, setQuantity] = useState('0');
  const [unit, setUnit] = useState('');
  const [expiry, setExpiry] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listInventory()
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [refresh]);

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    const qty = Number(quantity);
    if (name.trim() === '' || unit.trim() === '' || !Number.isInteger(qty) || qty < 0) {
      setSubmit({ kind: 'err' });
      return;
    }
    setSubmit({ kind: 'busy' });
    try {
      const created = await createInventory({
        name: name.trim(),
        category,
        quantity: qty,
        unit: unit.trim(),
        expiry: expiry.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setName('');
      setQuantity('0');
      setUnit('');
      setExpiry('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const catLabel = (c: InventoryCategory) => t(`inventory.categories.${c}`);

  return (
    <div className="intake-page inventory-page">
      <header className="list-head"><h1>{t('inventory.title')}</h1></header>
      <p className="muted">{t('inventory.intro')}</p>

      <section className="card" aria-label={t('inventory.add')}>
        <label className="field">
          <span>{t('inventory.nameLabel')}</span>
          <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('inventory.categoryLabel')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as InventoryCategory)}>
            {INVENTORY_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('inventory.quantityLabel')}</span>
          <input type="number" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('inventory.unitLabel')}</span>
          <input value={unit} maxLength={32} placeholder="件 / 包 / 公斤" onChange={(e) => setUnit(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('inventory.expiryLabel')}</span>
          <input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('inventory.adding') : t('inventory.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('inventory.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('inventory.failed')}</p>}
      </section>

      <section className="card" aria-label={t('inventory.listTitle')}>
        <h2>{t('inventory.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('inventory.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('inventory.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('inventory.colName')}</th><th>{t('inventory.colCategory')}</th><th>{t('inventory.colQty')}</th><th>{t('inventory.colUnit')}</th><th>{t('inventory.colExpiry')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.category ? catLabel(r.category) : ''}</td>
                  <td>{r.quantity ?? ''}</td>
                  <td>{r.unit}</td>
                  <td>{r.expiry}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
