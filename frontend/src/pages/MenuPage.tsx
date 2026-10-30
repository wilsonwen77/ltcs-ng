import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createMenu,
  listMenu,
  MENU_MEALS,
  MENU_DIET_TYPES,
  type MenuMeal,
  type MenuDietType,
  type MenuRow,
} from '../api/menu';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

export default function MenuPage() {
  const { t } = useTranslation();
  const [date, setDate] = useState('');
  const [meal, setMeal] = useState<MenuMeal>('lunch');
  const [dish, setDish] = useState('');
  const [dietType, setDietType] = useState<MenuDietType>('regular');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<MenuRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    listMenu()
      .then((list) => { if (live) setRows(list); })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [refresh]);

  async function onSubmit() {
    if (submit.kind === 'busy') return;
    if (date.trim() === '' || dish.trim() === '') { setSubmit({ kind: 'err' }); return; }
    setSubmit({ kind: 'busy' });
    try {
      const created = await createMenu({ date: date.trim(), meal, dish: dish.trim(), dietType });
      setSubmit({ kind: 'ok', id: created.id });
      setDish('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  const mealLabel = (m: MenuMeal) => t(`menu.meals.${m}`);
  const dietLabel = (d: MenuDietType) => t(`menu.dietTypes.${d}`);

  return (
    <div className="intake-page menu-page">
      <header className="list-head"><h1>{t('menu.title')}</h1></header>
      <p className="muted">{t('menu.intro')}</p>

      <section className="card" aria-label={t('menu.add')}>
        <label className="field">
          <span>{t('menu.dateLabel')}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('menu.mealLabel')}</span>
          <select value={meal} onChange={(e) => setMeal(e.target.value as MenuMeal)}>
            {MENU_MEALS.map((m) => <option key={m} value={m}>{mealLabel(m)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('menu.dishLabel')}</span>
          <input value={dish} maxLength={120} onChange={(e) => setDish(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('menu.dietTypeLabel')}</span>
          <select value={dietType} onChange={(e) => setDietType(e.target.value as MenuDietType)}>
            {MENU_DIET_TYPES.map((d) => <option key={d} value={d}>{dietLabel(d)}</option>)}
          </select>
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy'} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('menu.adding') : t('menu.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('menu.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('menu.failed')}</p>}
      </section>

      <section className="card" aria-label={t('menu.listTitle')}>
        <h2>{t('menu.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('menu.failed')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('menu.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('menu.colDate')}</th><th>{t('menu.colMeal')}</th><th>{t('menu.colDish')}</th><th>{t('menu.colDiet')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.date}</td>
                  <td>{r.meal ? mealLabel(r.meal) : ''}</td>
                  <td>{r.dish}</td>
                  <td>{r.dietType ? dietLabel(r.dietType) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
