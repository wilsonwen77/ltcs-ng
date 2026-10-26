// 健康報告趨勢頁：綁個案(route :id) → 跨期趨勢折線＋參考範圍帶＋比對表。
// 🔴 去敏：route id 須 opaque(非真名)才作業，否則 replace 導回；頁面只呈現臨床量測、不渲染真名。
// 🔴 PROD fail-closed：讀取失敗顯示錯誤、不假資料、不退 mock（api 層 NO_FALLBACK 已擋）。
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { fetchHealthReport, lastSource } from '../api/healthReport';
import type { TrendSeries } from '../api/healthReport';
import TrendChart from '../components/health/TrendChart';
import ComparisonTable from '../components/health/ComparisonTable';

export default function HealthReportPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [series, setSeries] = useState<TrendSeries[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState<'live' | 'mock'>('mock');

  // 🔴 去敏：非 opaque id（可能是真名）→ 不以該 id 查詢，視為守衛失敗（下方 Navigate）。
  const safe = isOpaquePatientId(id);

  useEffect(() => {
    if (!safe) return;
    let alive = true;
    setLoading(true);
    setErr(null);
    fetchHealthReport(id!)
      .then((rows) => {
        if (!alive) return;
        setSeries(rows);
        setSource(lastSource);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setErr((e as Error).message || t('healthReport.errGeneric')); // fail-closed：顯示錯誤、不假資料
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [safe, id, t]);

  // 🔴 去敏：route id 非 opaque → replace 導回清單，將真名從 URL 清除。
  if (!safe) return <Navigate to="/cases" replace />;

  return (
    <div className="intake-page health-report">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} aria-label={t('healthReport.backAria')}>
          {t('common.back')}
        </button>
      </div>
      <header className="list-head">
        <h1>{t('healthReport.title')}</h1>
        {/* 來源標示只在成功載入後顯示：loading/錯誤時顯示 mock pill 會誤導。 */}
        {!loading && !err && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('healthReport.sourceMock') : t('healthReport.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('healthReport.intro')}</p>

      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : err ? (
        <p className="alert" role="alert">{err}</p>
      ) : !series || series.length === 0 ? (
        <p className="muted">{t('healthReport.empty')}</p>
      ) : (
        <>
          <section className="card" aria-labelledby="hr-compare">
            <h2 id="hr-compare">{t('healthReport.compareTitle')}</h2>
            <ComparisonTable series={series} />
          </section>
          {series.map((s, i) => {
            const secId = `hr-sec-${i}`; // 以索引確保 id 唯一（key 消毒後可能碰撞）
            return (
              <section className="card" key={s.key} aria-labelledby={secId}>
                <h2 id={secId}>{s.display}<span className="hr-unit"> ({s.unit})</span></h2>
                <TrendChart series={s} />
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
