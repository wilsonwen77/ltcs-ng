// 照顧計畫檢視頁：讀 /fhir CarePlan/Goal/Task/CareTeam → 計畫/目標/活動(指派英碼)/團隊。
// 🔴 去敏：route id 須 opaque 才作業，否則 replace 導回；人員一律 roster 英碼 alias、不渲染真名。
// 🔴 PROD fail-closed：讀取失敗顯示錯誤、不假資料。(A) 送出對齊延後（等後端原子端點）。
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { fetchCarePlanView, lastSource, type CarePlanView } from '../api/carePlanView';

export default function CarePlanViewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [data, setData] = useState<CarePlanView | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState<'live' | 'mock'>('mock');

  const safe = isOpaquePatientId(id);

  useEffect(() => {
    if (!safe) return;
    let alive = true;
    setLoading(true);
    setErr(null);
    fetchCarePlanView(id!)
      .then((v) => {
        if (!alive) return;
        setData(v);
        setSource(lastSource);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        // 🔴 不洩技術錯誤字串（如 FHIR 500）到 UI；一律通用 i18n 文案，原訊息僅進 console。
        console.warn('[carePlanView]', (e as Error).message);
        setErr(t('carePlanView.errGeneric'));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [safe, id, t]);

  if (!safe) return <Navigate to="/cases" replace />;

  const empty = !data || (!data.plan && data.goals.length === 0 && data.tasks.length === 0 && data.team.length === 0);

  return (
    <div className="intake-page careplan-view">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(id!)}`)} aria-label={t('carePlanView.backAria')}>
          {t('common.back')}
        </button>
      </div>
      <header className="list-head">
        <h1>{t('carePlanView.title')}</h1>
        {!loading && !err && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('carePlanView.sourceMock') : t('carePlanView.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('carePlanView.intro')}</p>

      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : err ? (
        <p className="alert" role="alert">{err}</p>
      ) : empty ? (
        <p className="muted">{t('carePlanView.empty')}</p>
      ) : (
        <>
          {data!.plan && (
            <section className="card" aria-labelledby="cpv-plan">
              <h2 id="cpv-plan">{t('carePlanView.planTitle')}</h2>
              <dl className="kv">
                <div className="kv-row"><dt>{t('carePlanView.colTitle')}</dt><dd>{data!.plan.title || t('common.dash')}</dd></div>
                <div className="kv-row"><dt>{t('carePlanView.colStatus')}</dt><dd>{data!.plan.status || t('common.dash')}</dd></div>
              </dl>
            </section>
          )}
          {data!.goals.length > 0 && (
            <section className="card" aria-labelledby="cpv-goals">
              <h2 id="cpv-goals">{t('carePlanView.goalsTitle')}</h2>
              <ul className="cond-list">
                {data!.goals.map((g, i) => <li key={i}>{g.text}</li>)}
              </ul>
            </section>
          )}
          {data!.tasks.length > 0 && (
            <section className="card" aria-labelledby="cpv-tasks">
              <h2 id="cpv-tasks">{t('carePlanView.tasksTitle')}</h2>
              <table className="compare-table" aria-label={t('carePlanView.tasksTableAria')}>
                <thead>
                  <tr><th>{t('carePlanView.colActivity')}</th><th>{t('carePlanView.colAssignee')}</th></tr>
                </thead>
                <tbody>
                  {data!.tasks.map((tk, i) => (
                    <tr key={i}><td>{tk.text}</td><td>{tk.assigneeAlias}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {data!.team.length > 0 && (
            <section className="card" aria-labelledby="cpv-team">
              <h2 id="cpv-team">{t('carePlanView.teamTitle')}</h2>
              <ul className="cond-list">
                {data!.team.map((m, i) => <li key={i}>{m.alias} · {m.roleLabel}</li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
