// 四包錢計價試算頁：機構端試算——選 CMS 失能等級＋戶別＋服務碼×次數，顯示本月用量／各碼金額／
//   部分負擔自付／剩餘額度／超額自費。接後端 POST /billing/estimate；mock-first（後端未起退本地試算）。
// 🔴 純試算、非正式申報：本頁不送件、不扣額度、不寫入任何資源；官方值待逐格核對。
// 🔴 淡藍泛光主題（沿用既有 class 與 var，不改主題）。
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listChargeCodes, type ChargeCodeRow } from '../api/chargeReference';
import {
  estimateBilling,
  lastSource,
  HOUSEHOLD_TYPES,
  type BillingEstimate,
  type EstimateItem,
  type HouseholdType,
} from '../api/chargeEstimate';
import Icon from '../components/Icon';
import i18n from '../i18n';

const CMS_LEVELS = [2, 3, 4, 5, 6, 7, 8];

/** 金額純格式化（locale-aware）：數字→「1,700 元」/「NT$1,700」；null→待核對。 */
function money(n: number | null | undefined, pending: string): string {
  return typeof n === 'number' ? i18n.t('common.money', { value: n.toLocaleString('en-US') }) : pending;
}
function pct(r: number | null | undefined, pending: string): string {
  return typeof r === 'number' ? `${Math.round(r * 100)}%` : pending;
}

export default function ChargeEstimatePage() {
  const { t } = useTranslation();
  const [cmsLevel, setCmsLevel] = useState(4);
  const [household, setHousehold] = useState<HouseholdType>('general');
  const [remoteIsland, setRemoteIsland] = useState(false);
  const [codes, setCodes] = useState<ChargeCodeRow[]>([]);
  const [pendingCodes, setPendingCodes] = useState<string[]>([]);
  const [selectedCode, setSelectedCode] = useState('');
  const [qty, setQty] = useState('1');
  const [items, setItems] = useState<EstimateItem[]>([]);
  const [result, setResult] = useState<BillingEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [error, setError] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('mock');

  const pending = t('chargeEstimate.pendingValue');

  useEffect(() => {
    let alive = true;
    listChargeCodes()
      .then((c) => {
        if (!alive) return;
        setCodes(c.entries);
        setPendingCodes(c.pendingReview);
        if (c.entries[0]) setSelectedCode(c.entries[0].code);
      })
      .catch(() => { /* 碼表載入失敗：下拉留空，不阻斷頁面 */ });
    return () => { alive = false; };
  }, []);

  const priceOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of codes) m.set(r.code, remoteIsland ? r.remoteIslandPrice : r.unitPrice);
    return m;
  }, [codes, remoteIsland]);

  function addItem() {
    const n = Math.floor(Number(qty));
    if (!selectedCode || !Number.isFinite(n) || n <= 0) return;
    setItems((prev) => {
      const idx = prev.findIndex((p) => p.code === selectedCode);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { code: selectedCode, quantity: next[idx].quantity + n };
        return next;
      }
      return [...prev, { code: selectedCode, quantity: n }];
    });
    setResult(null); // 清單變動後舊試算失效
  }
  function removeItem(code: string) {
    setItems((prev) => prev.filter((p) => p.code !== code));
    setResult(null);
  }

  async function runEstimate() {
    if (estimating || items.length === 0) return;
    setEstimating(true);
    setError(false);
    try {
      const r = await estimateBilling({ cmsLevel, householdType: household, items, remoteIsland });
      setResult(r);
      setSource(lastSource);
    } catch {
      setResult(null);
      setError(true);
    } finally {
      setEstimating(false);
    }
  }

  return (
    <div className="intake-page">
      <header className="detail-head">
        <div>
          <h1>{t('chargeEstimate.title')}</h1>
          <p className="muted">{t('chargeEstimate.intro')}</p>
        </div>
        {result && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('chargeEstimate.sourceMock') : t('chargeEstimate.sourceLive')}
          </span>
        )}
      </header>

      {/* 🔴 紅線橫幅：試算、非正式申報、官方值待覆核、不送件 */}
      <p className="muted" role="note">{t('chargeEstimate.redlineNote')}</p>

      <section className="card" aria-labelledby="ce-input">
        <div className="list-head"><h2 id="ce-input">{t('chargeEstimate.inputTitle')}</h2></div>

        <label className="field">
          <span>{t('chargeEstimate.cmsLabel')}</span>
          <select value={cmsLevel} onChange={(e) => { setCmsLevel(Number(e.target.value)); setResult(null); }}>
            {CMS_LEVELS.map((l) => <option key={l} value={l}>{t('chargeEstimate.levelN', { n: l })}</option>)}
          </select>
        </label>

        <label className="field">
          <span>{t('chargeEstimate.householdLabel')}</span>
          <select value={household} onChange={(e) => { setHousehold(e.target.value as HouseholdType); setResult(null); }}>
            {HOUSEHOLD_TYPES.map((h) => <option key={h} value={h}>{t(`chargeEstimate.household.${h}` as never)}</option>)}
          </select>
        </label>

        <label className="field field-check">
          <input type="checkbox" checked={remoteIsland} onChange={(e) => { setRemoteIsland(e.target.checked); setResult(null); }} />
          <span>{t('chargeEstimate.remoteIsland')}</span>
        </label>

        <div className="ce-add-row">
          <label className="field">
            <span>{t('chargeEstimate.codeLabel')}</span>
            <select value={selectedCode} onChange={(e) => setSelectedCode(e.target.value)} aria-label={t('chargeEstimate.codeLabel')}>
              {codes.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.code} ({money(remoteIsland ? r.remoteIslandPrice : r.unitPrice, pending)})
                </option>
              ))}
              {pendingCodes.map((c) => (
                <option key={c} value={c}>{c} ({pending})</option>
              ))}
            </select>
          </label>
          <label className="field ce-qty">
            <span>{t('chargeEstimate.qtyLabel')}</span>
            <input type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
          </label>
          <button type="button" className="btn-text" onClick={addItem} disabled={!selectedCode}>
            <Icon name="charge" /> {t('chargeEstimate.addItem')}
          </button>
        </div>

        {items.length === 0 ? (
          <p className="muted">{t('chargeEstimate.itemsEmpty')}</p>
        ) : (
          <table className="compare-table">
            <thead>
              <tr>
                <th>{t('chargeEstimate.colCode')}</th>
                <th>{t('chargeEstimate.colUnit')}</th>
                <th>{t('chargeEstimate.colQty')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.code}>
                  <td>{it.code}</td>
                  <td>{money(priceOf.get(it.code) ?? null, pending)}</td>
                  <td>{it.quantity}</td>
                  <td><button type="button" className="btn-text" onClick={() => removeItem(it.code)}>{t('chargeEstimate.remove')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <button type="button" className="btn-primary" disabled={estimating || items.length === 0} onClick={runEstimate}>
          {estimating ? t('chargeEstimate.estimating') : t('chargeEstimate.runEstimate')}
        </button>
        {error && <p className="alert" role="alert">{t('chargeEstimate.failed')}</p>}
      </section>

      {result && (
        <>
          <section className="card" aria-labelledby="ce-lines">
            <div className="list-head"><h2 id="ce-lines">{t('chargeEstimate.linesTitle')}</h2></div>
            <table className="compare-table">
              <thead>
                <tr>
                  <th>{t('chargeEstimate.colCode')}</th>
                  <th>{t('chargeEstimate.colUnit')}</th>
                  <th>{t('chargeEstimate.colQty')}</th>
                  <th>{t('chargeEstimate.colSubtotal')}</th>
                </tr>
              </thead>
              <tbody>
                {result.lines.map((l) => (
                  <tr key={l.code}>
                    <td>{l.code}</td>
                    <td>{money(l.unitPrice, pending)}</td>
                    <td>{l.quantity}</td>
                    <td>{l.pending ? <span className="muted">{pending}</span> : money(l.subtotal, pending)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {result.hasPending && <p className="muted">{t('chargeEstimate.pendingNote')}</p>}
          </section>

          <section className="card" aria-labelledby="ce-summary">
            <div className="list-head"><h2 id="ce-summary">{t('chargeEstimate.summaryTitle')}</h2></div>
            <p className="muted">{t('chargeEstimate.model')}</p>
            <dl className="kv">
              <div className="kv-row"><dt>{t('chargeEstimate.monthlyQuota')}</dt><dd>{money(result.monthlyQuota, pending)}</dd></div>
              <div className="kv-row"><dt>{t('chargeEstimate.usedAmount')}</dt><dd>{money(result.usedAmount, pending)}</dd></div>
              <div className="kv-row"><dt>{t('chargeEstimate.copayRatio')}</dt><dd>{pct(result.copayRatio, pending)}</dd></div>
              <div className="kv-row"><dt>{t('chargeEstimate.copayAmount')}</dt><dd>{money(result.copayAmount, pending)}</dd></div>
              <div className="kv-row"><dt>{t('chargeEstimate.govSubsidy')}</dt><dd>{money(result.govSubsidy, pending)}</dd></div>
              <div className="kv-row"><dt>{t('chargeEstimate.overQuotaSelfPay')}</dt><dd>{money(result.overQuotaSelfPay, pending)}</dd></div>
              <div className="kv-row ce-strong"><dt>{t('chargeEstimate.totalSelfPay')}</dt><dd>{money(result.totalSelfPay, pending)}</dd></div>
              <div className="kv-row ce-strong"><dt>{t('chargeEstimate.remainingQuota')}</dt><dd>{money(result.remainingQuota, pending)}</dd></div>
            </dl>
            <p className="muted">{t('chargeEstimate.disclaimer')}</p>
          </section>
        </>
      )}
    </div>
  );
}
