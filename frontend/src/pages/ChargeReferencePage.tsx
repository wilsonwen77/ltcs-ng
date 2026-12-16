// 長照給付碼表／費率即時查詢頁（唯讀參考）。北極星：機構端立即點擊查詢、好用便利。
// 🔴 純查詢顯示：只顯示官方「參考值」＋來源，本頁不計價、不扣額度、不申報（無任何送出/計算動作）。
// 🔴 pending/待核對項明標「待官方逐格核對」，不以臆造值充數。mock-first fallback（後端未連退示範）。
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getOfficialRates,
  lastSource,
  listChargeCodes,
  type ChargeCodeResult,
  type CopayTriple,
  type OfficialRates,
} from '../api/chargeReference';
import Icon from '../components/Icon';
import i18n from '../i18n';

type Tab = 'codes' | 'rates';

/** 金額顯示（locale-aware，純格式化非計算）：數字→「1,700 元」/「NT$1,700」；null→待核對。 */
function money(n: number | null | undefined, pending: string): string {
  return typeof n === 'number' ? i18n.t('common.money', { value: n.toLocaleString('en-US') }) : pending;
}
/** 比率顯示（純格式化）：0.16→「16%」；null→待核對。 */
function pct(r: number | null | undefined, pending: string): string {
  return typeof r === 'number' ? `${Math.round(r * 100)}%` : pending;
}

export default function ChargeReferencePage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('codes');
  const [codes, setCodes] = useState<ChargeCodeResult | null>(null);
  const [rates, setRates] = useState<OfficialRates | null>(null);
  const [source, setSource] = useState<'live' | 'mock'>('mock');
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    // 兩筆皆唯讀、同一後端；依序載入後取 lastSource 作頁層單一來源標記（有任一退 mock 即標示範）。
    listChargeCodes()
      .then((c) => {
        if (alive) setCodes(c);
        return getOfficialRates();
      })
      .then((r) => {
        if (!alive) return;
        setRates(r);
        setSource(lastSource);
      })
      .catch(() => {
        /* PROD fail-closed：任一失敗則該區塊維持空、頁層顯示載入提示 */
        if (alive) setSource(lastSource);
      });
    return () => { alive = false; };
  }, []);

  const pending = t('chargeReference.pendingValue');
  const filtered = useMemo(() => {
    const rows = codes?.entries ?? [];
    const key = q.trim().toUpperCase();
    if (!key) return rows;
    return rows.filter((r) => r.code.toUpperCase().includes(key));
  }, [codes, q]);

  const copayRows: { key: string; triple: CopayTriple }[] = rates
    ? [
        { key: 'careAndProfessional', triple: rates.copayRatio.careAndProfessional },
        { key: 'respite', triple: rates.copayRatio.respite },
        { key: 'assistiveDevice', triple: rates.copayRatio.assistiveDevice },
      ]
    : [];
  const pendingKeys = rates ? Object.keys(rates.pending) : [];

  return (
    <div className="intake-page">
      <header className="detail-head">
        <div>
          <h1>{t('chargeReference.title')}</h1>
          <p className="muted">{t('chargeReference.intro')}</p>
        </div>
        <span className={`source-pill ${source}`}>
          {source === 'mock' ? t('chargeReference.sourceMock') : t('chargeReference.sourceLive')}
        </span>
      </header>

      {/* 🔴 紅線橫幅：參考值、待官方核對、本系統不計費/不扣額度/不申報 */}
      <p className="muted" role="note">{t('chargeReference.redlineNote')}</p>

      <div className="subsystem-switch" role="tablist" aria-label={t('chargeReference.tabAria')}>
        <button
          role="tab"
          aria-selected={tab === 'codes'}
          className={`subsystem-tab${tab === 'codes' ? ' active' : ''}`}
          onClick={() => setTab('codes')}
        >
          <Icon name="charge" /> {t('chargeReference.tabCodes')}
        </button>
        <button
          role="tab"
          aria-selected={tab === 'rates'}
          className={`subsystem-tab${tab === 'rates' ? ' active' : ''}`}
          onClick={() => setTab('rates')}
        >
          <Icon name="chart" /> {t('chargeReference.tabRates')}
        </button>
      </div>

      {tab === 'codes' && (
        <section className="card" aria-labelledby="cr-codes">
          <div className="list-head"><h2 id="cr-codes">{t('chargeReference.tabCodes')}</h2></div>
          <label className="field">
            <span>{t('chargeReference.searchLabel')}</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('chargeReference.searchPlaceholder')}
              aria-label={t('chargeReference.searchLabel')}
            />
          </label>
          <p className="muted">{t('chargeReference.sourceTable4')}</p>
          {!codes ? (
            <p className="muted">{t('common.loading')}</p>
          ) : (
            <>
              <p className="muted">{t('chargeReference.codesCount', { n: filtered.length })}</p>
              {filtered.length === 0 ? (
                <p className="muted">{t('chargeReference.codesEmpty')}</p>
              ) : (
                <table className="compare-table">
                  <thead>
                    <tr>
                      <th>{t('chargeReference.colCode')}</th>
                      <th>{t('chargeReference.colGeneral')}</th>
                      <th>{t('chargeReference.colRemote')}</th>
                      <th>{t('chargeReference.colSource')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r) => (
                      <tr key={r.code}>
                        <td>{r.code}</td>
                        <td>{money(r.unitPrice, pending)}</td>
                        <td>{money(r.remoteIslandPrice, pending)}</td>
                        <td className="muted">{t('chargeReference.table4')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {codes.pendingReview.length > 0 && (
                <p className="muted">
                  {t('chargeReference.pendingCodes', { codes: codes.pendingReview.join('、') })}
                </p>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'rates' && (
        !rates ? (
          <section className="card"><p className="muted">{t('common.loading')}</p></section>
        ) : (
          <>
            {/* 區塊1：CMS 失能等級每月額度（第1包） */}
            <section className="card" aria-labelledby="cr-cms">
              <div className="list-head"><h2 id="cr-cms">{t('chargeReference.cmsTitle')}</h2></div>
              <table className="compare-table">
                <thead><tr><th>{t('chargeReference.cmsLevel')}</th><th>{t('chargeReference.cmsAmount')}</th></tr></thead>
                <tbody>
                  {Object.entries(rates.cmsMonthlyQuota).map(([lvl, amt]) => (
                    <tr key={lvl}><td>{t('chargeReference.levelN', { n: lvl })}</td><td>{money(amt, pending)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">{t('chargeReference.sourceTable2')}</p>
            </section>

            {/* 區塊2：喘息服務年度上限（第4包） */}
            <section className="card" aria-labelledby="cr-respite">
              <div className="list-head"><h2 id="cr-respite">{t('chargeReference.respiteTitle')}</h2></div>
              <table className="compare-table">
                <tbody>
                  <tr><td>{t('chargeReference.respiteL2to6')}</td><td>{money(rates.respiteAnnualQuota.level2to6, pending)}</td></tr>
                  <tr><td>{t('chargeReference.respiteL7to8')}</td><td>{money(rates.respiteAnnualQuota.level7to8, pending)}</td></tr>
                </tbody>
              </table>
              <p className="muted">{t('chargeReference.sourceTable2')}</p>
            </section>

            {/* 區塊3：輔具及居家無障礙額度（第3包，每3年） */}
            <section className="card" aria-labelledby="cr-device">
              <div className="list-head"><h2 id="cr-device">{t('chargeReference.deviceTitle')}</h2></div>
              <table className="compare-table">
                <tbody>
                  <tr><td>{t('chargeReference.deviceGroup1')}</td><td>{money(rates.assistiveDeviceQuota.group1Traditional, pending)}</td></tr>
                  <tr><td>{t('chargeReference.deviceGroup2')}</td><td>{money(rates.assistiveDeviceQuota.group2SmartTech, pending)}</td></tr>
                </tbody>
              </table>
              <p className="muted">{t('chargeReference.sourceTable2')}</p>
            </section>

            {/* 區塊4：部分負擔比率（附表五，身分三類） */}
            <section className="card" aria-labelledby="cr-copay">
              <div className="list-head"><h2 id="cr-copay">{t('chargeReference.copayTitle')}</h2></div>
              <table className="compare-table">
                <thead>
                  <tr>
                    <th>{t('chargeReference.copayPackage')}</th>
                    <th>{t('chargeReference.copayType1')}</th>
                    <th>{t('chargeReference.copayType2')}</th>
                    <th>{t('chargeReference.copayType3')}</th>
                  </tr>
                </thead>
                <tbody>
                  {copayRows.map((row) => (
                    <tr key={row.key}>
                      <td>{t(`chargeReference.copayRows.${row.key}` as never)}</td>
                      <td>{pct(row.triple.type1, pending)}</td>
                      <td>{pct(row.triple.type2, pending)}</td>
                      <td>{pct(row.triple.type3, pending)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">{t('chargeReference.sourceTable5')}</p>
            </section>

            {/* 區塊5：外籍看護家庭第1包額度比率（第10條） */}
            <section className="card" aria-labelledby="cr-foreign">
              <div className="list-head"><h2 id="cr-foreign">{t('chargeReference.foreignTitle')}</h2></div>
              <p><b>{pct(rates.foreignCaregiverQuotaRatio, pending)}</b></p>
              <p className="muted">{t('chargeReference.sourceArticle10')}</p>
            </section>

            {/* 區塊6：待官方逐格核對（未納入項） */}
            {pendingKeys.length > 0 && (
              <section className="card" aria-labelledby="cr-pending">
                <div className="list-head"><h2 id="cr-pending">{t('chargeReference.pendingTitle')}</h2></div>
                <ul className="cond-list">
                  {pendingKeys.map((k) => (
                    <li key={k}>{t(`chargeReference.pendingItems.${k}` as never, k)}：<span className="muted">{pending}</span></li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
      )}
    </div>
  );
}
