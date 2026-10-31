// 機構統計／評鑑視圖（Batch 9）。
// 真接視圖＝評鑑核心指標（跌倒率 /fall-stats、壓瘡率 /wound-stats 月統計；形狀對齊 p0b 定稿 3f57611）。
// 入住率/床位占用＝佔位卡（待 p0b 床數普查 census 來源，暫不真接、避免死碼）。
// 沿用既有 StatCard＋charts（Donut），無第三方；失敗優雅退示意值並明標「示意資料」。
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getFallStatsMonthly, type FallStatsMonthly } from '../api/fallStats';
import { getWoundStatsMonthly, type WoundStatsMonthly } from '../api/woundStats';
import { getServiceStatsMonthly, type ServiceStatsMonthly } from '../api/serviceStats';
import StatCard from '../components/StatCard';
import Icon from '../components/Icon';
import { Donut } from '../components/charts';

/** 台北當月 YYYY-MM（避免 UTC toISOString 在月初凌晨跨月）。 */
function currentTaipeiMonth(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }).slice(0, 7);
}

const FALL_SAMPLE: FallStatsMonthly = {
  month: '', asOf: '', total: 7, byInjuryLevel: { none: 4, minor: 2, major: 1 }, uniquePatients: 6, avgPerPatient: 1.2,
};
const WOUND_SAMPLE: WoundStatsMonthly = {
  month: '', asOf: '', total: 5, byStage: { 'stage-1': 2, 'stage-2': 2, 'stage-3': 1 }, uniquePatients: 4, avgPerPatient: 1.3,
};
const SERVICE_SAMPLE: ServiceStatsMonthly = {
  month: '', asOf: '', total: 42,
  byActivity: { bathing: 8, repositioning: 10, feeding: 6, toileting: 7, 'medication-assist': 4, 'vital-signs': 3, 'rehab-assist': 2, escort: 1, companionship: 1 },
  distinctPatients: 9,
};

/** 人均件數顯示：null（0 住民）→「—」，否則一位小數。 */
function avgText(v: number | null): string {
  return v == null ? '—' : v.toFixed(1);
}

export default function StatisticsPage() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(currentTaipeiMonth());
  const [fall, setFall] = useState<{ data: FallStatsMonthly; live: boolean }>({ data: FALL_SAMPLE, live: false });
  const [wound, setWound] = useState<{ data: WoundStatsMonthly; live: boolean }>({ data: WOUND_SAMPLE, live: false });
  const [service, setService] = useState<{ data: ServiceStatsMonthly; live: boolean }>({ data: SERVICE_SAMPLE, live: false });

  useEffect(() => {
    let alive = true;
    getFallStatsMonthly(month)
      .then((d) => { if (alive) setFall({ data: d, live: true }); })
      .catch(() => { if (alive) setFall({ data: { ...FALL_SAMPLE, month }, live: false }); });
    getWoundStatsMonthly(month)
      .then((d) => { if (alive) setWound({ data: d, live: true }); })
      .catch(() => { if (alive) setWound({ data: { ...WOUND_SAMPLE, month }, live: false }); });
    getServiceStatsMonthly(month)
      .then((d) => { if (alive) setService({ data: d, live: true }); })
      .catch(() => { if (alive) setService({ data: { ...SERVICE_SAMPLE, month }, live: false }); });
    return () => { alive = false; };
  }, [month]);

  const note = (live: boolean) => (live ? t('statistics.live') : t('statistics.sample'));
  const f = fall.data;
  const w = wound.data;
  const sv = service.data;
  const stageEntries = Object.entries(w.byStage);
  const activityEntries = Object.entries(sv.byActivity);

  return (
    <div className="intake-page dashboard-page statistics-page">
      <div className="dash-head"><h1>{t('statistics.title')}</h1></div>

      <div style={{ margin: '12px 0', display: 'flex', gap: 10, alignItems: 'flex-end' }}>
        <label className="field">
          <span>{t('statistics.month')}</span>
          <input type="month" value={month} max={currentTaipeiMonth()} onChange={(e) => setMonth(e.target.value || currentTaipeiMonth())} />
        </label>
      </div>

      {/* 入住率/床位占用：佔位卡（待床數普查來源，暫不真接） */}
      <section className="card">
        <div className="list-head"><h2><Icon name="home" /> {t('statistics.occupancyPlaceholder.title')}</h2></div>
        <p className="muted">{t('statistics.occupancyPlaceholder.pending')}</p>
      </section>

      <h2 style={{ margin: '18px 0 10px', fontSize: '1.05rem' }}>{t('statistics.evaluation.title')}</h2>

      <div className="dash-grid">
        {/* 跌倒率 */}
        <section className="card">
          <div className="list-head"><h2><Icon name="fall" /> {t('statistics.evaluation.fall')}</h2></div>
          <div className="dash-stats">
            <StatCard icon="fall" tone="danger" label={t('statistics.evaluation.total')} value={String(f.total)} note={note(fall.live)} />
            <StatCard icon="residents" tone="blue" label={t('statistics.evaluation.uniquePatients')} value={String(f.uniquePatients)} note={note(fall.live)} />
            <StatCard icon="chart" tone="pink" label={t('statistics.evaluation.avgPerPatient')} value={avgText(f.avgPerPatient)} note={note(fall.live)} />
          </div>
          <div className="dash-donut">
            <Donut
              total={f.total}
              centerTop={String(f.total)}
              centerSub={t('statistics.evaluation.byInjury')}
              segments={[
                { value: f.byInjuryLevel.none, color: 'var(--ok)' },
                { value: f.byInjuryLevel.minor, color: 'var(--warn)' },
                { value: f.byInjuryLevel.major, color: 'var(--danger)' },
              ]}
            />
            <div className="dash-leg">
              <div className="row"><span className="dot" style={{ background: 'var(--ok)' }} />{t('statistics.evaluation.injury.none')}<b>{f.byInjuryLevel.none}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--warn)' }} />{t('statistics.evaluation.injury.minor')}<b>{f.byInjuryLevel.minor}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--danger)' }} />{t('statistics.evaluation.injury.major')}<b>{f.byInjuryLevel.major}</b></div>
            </div>
          </div>
          <p className="statcard-note" style={{ marginTop: 8 }}>{note(fall.live)}</p>
        </section>

        {/* 壓瘡率 */}
        <section className="card">
          <div className="list-head"><h2><Icon name="wound" /> {t('statistics.evaluation.wound')}</h2></div>
          <div className="dash-stats">
            <StatCard icon="wound" tone="danger" label={t('statistics.evaluation.total')} value={String(w.total)} note={note(wound.live)} />
            <StatCard icon="residents" tone="blue" label={t('statistics.evaluation.uniquePatients')} value={String(w.uniquePatients)} note={note(wound.live)} />
            <StatCard icon="chart" tone="pink" label={t('statistics.evaluation.avgPerPatient')} value={avgText(w.avgPerPatient)} note={note(wound.live)} />
          </div>
          <div className="list-head" style={{ marginTop: 6 }}><h3 className="med-detail-sub">{t('statistics.evaluation.byStage')}</h3></div>
          {stageEntries.length === 0 ? (
            <p className="muted">{t('statistics.evaluation.noData')}</p>
          ) : (
            <table className="compare-table">
              <thead><tr><th>{t('statistics.evaluation.stage')}</th><th>{t('statistics.evaluation.count')}</th></tr></thead>
              <tbody>
                {stageEntries.map(([stage, count]) => (
                  <tr key={stage}><td>{t(`statistics.evaluation.stages.${stage}`, stage)}</td><td>{count}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="statcard-note" style={{ marginTop: 8 }}>{note(wound.live)}</p>
        </section>
      </div>

      <h2 style={{ margin: '18px 0 10px', fontSize: '1.05rem' }}>{t('statistics.service.title')}</h2>
      <section className="card">
        <div className="list-head"><h2><Icon name="handover" /> {t('statistics.service.title')}</h2></div>
        <div className="dash-stats">
          <StatCard icon="handover" tone="blue" label={t('statistics.service.total')} value={String(sv.total)} note={note(service.live)} />
          <StatCard icon="residents" tone="pink" label={t('statistics.service.distinctPatients')} value={String(sv.distinctPatients)} note={note(service.live)} />
        </div>
        <div className="list-head" style={{ marginTop: 6 }}><h3 className="med-detail-sub">{t('statistics.service.byActivity')}</h3></div>
        {activityEntries.length === 0 ? (
          <p className="muted">{t('statistics.service.noData')}</p>
        ) : (
          <table className="compare-table">
            <thead><tr><th>{t('statistics.service.activity')}</th><th>{t('statistics.service.count')}</th></tr></thead>
            <tbody>
              {activityEntries.map(([activity, count]) => (
                <tr key={activity}><td>{t(`statistics.service.activities.${activity}`, activity)}</td><td>{count}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="statcard-note" style={{ marginTop: 8 }}>{note(service.live)}</p>
      </section>
    </div>
  );
}
