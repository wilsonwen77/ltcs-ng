// 評估結果呈現頁：讀 /fhir/Observation → 巴氏量表跨期趨勢（複用健康報告 TrendChart）＋ CMS 等級歷史。
// 🔴 去敏：route id 須 opaque 才作業，否則 replace 導回；只呈現臨床量測、不渲染真名。
// 🔴 PROD fail-closed：讀取失敗顯示錯誤、不假資料。
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { fetchAssessmentResults, lastSource, type AssessmentResults } from '../api/assessmentResults';
import TrendChart from '../components/health/TrendChart';

export default function AssessmentResultsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [data, setData] = useState<AssessmentResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState<'live' | 'mock'>('mock');

  const safe = isOpaquePatientId(id);

  useEffect(() => {
    if (!safe) return;
    let alive = true;
    setLoading(true);
    setErr(null);
    fetchAssessmentResults(id!)
      .then((r) => {
        if (!alive) return;
        setData(r);
        setSource(lastSource);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setErr((e as Error).message || t('assessmentResults.errGeneric'));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [safe, id, t]);

  if (!safe) return <Navigate to="/cases" replace />;

  const empty = !data || (!data.barthel && data.cms.length === 0);
  const latestCms = data && data.cms.length ? data.cms[data.cms.length - 1] : null;

  return (
    <div className="intake-page assessment-results">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} aria-label={t('assessmentResults.backAria')}>
          {t('common.back')}
        </button>
      </div>
      <header className="list-head">
        <h1>{t('assessmentResults.title')}</h1>
        {!loading && !err && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('assessmentResults.sourceMock') : t('assessmentResults.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('assessmentResults.intro')}</p>

      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : err ? (
        <p className="alert" role="alert">{err}</p>
      ) : empty ? (
        <p className="muted">{t('assessmentResults.empty')}</p>
      ) : (
        <>
          {data!.barthel && (
            <section className="card" aria-labelledby="ar-barthel">
              <h2 id="ar-barthel">{t('assessmentResults.barthelTitle')}<span className="hr-unit"> ({data!.barthel.unit})</span></h2>
              <TrendChart series={data!.barthel} />
            </section>
          )}
          {data!.cms.length > 0 && (
            <section className="card" aria-labelledby="ar-cms">
              <h2 id="ar-cms">{t('assessmentResults.cmsTitle')}</h2>
              {latestCms && (
                <p className="muted">{t('assessmentResults.cmsLatest')}：<strong>{latestCms.display}</strong></p>
              )}
              <table className="compare-table" aria-label={t('assessmentResults.cmsTableAria')}>
                <thead>
                  <tr>
                    <th>{t('assessmentResults.colDate')}</th>
                    <th>{t('assessmentResults.colLevel')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data!.cms.map((c) => (
                    <tr key={`${c.effective}-${c.code}`}>
                      <td>{c.effective}</td>
                      <td>{c.display}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  );
}
