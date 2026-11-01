import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  categoryOf,
  createPersonnel,
  lifecycleOf,
  listPersonnel,
  PERSONNEL_CATEGORIES,
  type PersonnelCategory,
  type PractitionerResource,
} from '../api/personnel';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

export default function PersonnelPage() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PersonnelCategory>('care-service');
  const [licenseNo, setLicenseNo] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [filter, setFilter] = useState<PersonnelCategory | ''>('');
  const [rows, setRows] = useState<PractitionerResource[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listPersonnel(filter || undefined)
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [filter, refresh]);

  async function onSubmit() {
    if (submit.kind === 'busy' || name.trim() === '') return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createPersonnel({ name: name.trim(), category, licenseNo: licenseNo.trim() || undefined });
      setSubmit({ kind: 'ok', id: String(created.id) });
      setName(''); setLicenseNo('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const catLabel = (c: PersonnelCategory) => t(`personnel.categories.${c}`);

  return (
    <div className="intake-page personnel-page">
      <header className="list-head"><h1>{t('personnel.title')}</h1></header>
      <p className="muted">{t('personnel.intro')}</p>

      <section className="card" aria-label={t('personnel.add')}>
        <label className="field">
          <span>{t('personnel.nameLabel')}</span>
          <input value={name} maxLength={200} placeholder={t('personnel.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('personnel.categoryLabel')}</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as PersonnelCategory)}>
            {PERSONNEL_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('personnel.licenseLabel')}</span>
          <input value={licenseNo} maxLength={64} onChange={(e) => setLicenseNo(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || name.trim() === ''} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('personnel.adding') : t('personnel.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('personnel.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('personnel.failed')}</p>}
      </section>

      <section className="card" aria-label={t('personnel.listTitle')}>
        <div className="list-head">
          <h2>{t('personnel.listTitle')}</h2>
          <select value={filter} onChange={(e) => setFilter(e.target.value as PersonnelCategory | '')} aria-label={t('personnel.categoryLabel')}>
            <option value="">{t('personnel.filterAll')}</option>
            {PERSONNEL_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
          </select>
        </div>
        {loadErr ? (
          <p className="alert" role="alert">{t('personnel.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('personnel.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('personnel.colName')}</th><th>{t('personnel.colCategory')}</th><th>{t('personnel.colLicense')}</th><th>{t('personnel.colStatus')}</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const cat = categoryOf(r);
                const lifecycle = lifecycleOf(r);
                const status = lifecycle.event === 'departure'
                  ? t('personnel.statusDeparture')
                  : lifecycle.event === 'death'
                    ? t('personnel.statusDeath')
                    : t('personnel.statusActive');
                return (
                  <tr key={String(r.id)}>
                    <td>{String(r.name?.[0]?.text ?? '')}</td>
                    <td>{cat ? catLabel(cat) : ''}</td>
                    <td>{String(r.qualification?.[0]?.identifier?.[0]?.value ?? '')}</td>
                    <td>{status}{lifecycle.eventDate ? `（${lifecycle.eventDate}）` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
