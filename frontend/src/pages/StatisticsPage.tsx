// 機構統計／評鑑視圖（Batch 9）。
// 段1 真接視圖＝評鑑核心指標（跌倒率 /fall-stats、壓瘡率 /wound-stats，月統計）。
// 入住率/床位占用＝佔位卡（待 p0b 床數普查 census 來源，暫不真接、避免死碼）。
// 沿用既有 StatCard＋charts（Donut），無第三方；失敗優雅退示意值並明標「示意資料」。
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getFallStatsMonthly, type FallStatsMonthly } from '../api/fallStats';
import { getWoundStatsMonthly, type WoundStatsMonthly } from '../api/woundStats';
import StatCard from '../components/StatCard';
import Icon from '../components/Icon';
import { Donut } from '../components/charts';

/** 台北當月 YYYY-MM（避免 UTC toISOString 在月初凌晨跨月）。 */
function currentTaipeiMonth(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }).slice(0, 7);
}

const FALL_SAMPLE: FallStatsMonthly = {
  month: '', asOf: '', total: 7, byInjury: { none: 4, minor: 2, severe: 1 }, distinctPatients: 6, avgPerPatient: 1.2,
};
const WOUND_SAMPLE: WoundStatsMonthly = {
  month: '', asOf: '', total: 5, byStage: { stage1: 2, stage2: 2, stage3: 1 }, distinctPatients: 4, avgPerPatient: 1.3,
};

export default function StatisticsPage() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(currentTaipeiMonth());
  const [fall, setFall] = useState<{ data: FallStatsMonthly; live: boolean }>({ data: FALL_SAMPLE, live: false });
  const [wound, setWound] = useState<{ data: WoundStatsMonthly; live: boolean }>({ data: WOUND_SAMPLE, live: false });

  useEffect(() => {
    let alive = true;
    getFallStatsMonthly(month)
      .then((d) => { if (alive) setFall({ data: d, live: true }); })
      .catch(() => { if (alive) setFall({ data: { ...FALL_SAMPLE, month }, live: false }); });
    getWoundStatsMonthly(month)
      .then((d) => { if (alive) setWound({ data: d, live: true }); })
      .catch(() => { if (alive) setWound({ data: { ...WOUND_SAMPLE, month }, live: false }); });
    return () => { alive = false; };
  }, [month]);

  const note = (live: boolean) => (live ? t('statistics.live') : t('statistics.sample'));
  const f = fall.data;
  const w = wound.data;
  const stageEntries = Object.entries(w.byStage);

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
            <StatCard icon="residents" tone="blue" label={t('statistics.evaluation.distinctPatients')} value={String(f.distinctPatients)} note={note(fall.live)} />
            <StatCard icon="chart" tone="pink" label={t('statistics.evaluation.avgPerPatient')} value={f.avgPerPatient.toFixed(1)} note={note(fall.live)} />
          </div>
          <div className="dash-donut">
            <Donut
              total={f.total}
              centerTop={String(f.total)}
              centerSub={t('statistics.evaluation.byInjury')}
              segments={[
                { value: f.byInjury.none, color: 'var(--ok)' },
                { value: f.byInjury.minor, color: 'var(--warn)' },
                { value: f.byInjury.severe, color: 'var(--danger)' },
              ]}
            />
            <div className="dash-leg">
              <div className="row"><span className="dot" style={{ background: 'var(--ok)' }} />{t('statistics.evaluation.injury.none')}<b>{f.byInjury.none}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--warn)' }} />{t('statistics.evaluation.injury.minor')}<b>{f.byInjury.minor}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--danger)' }} />{t('statistics.evaluation.injury.severe')}<b>{f.byInjury.severe}</b></div>
            </div>
          </div>
          <p className="statcard-note" style={{ marginTop: 8 }}>{note(fall.live)}</p>
        </section>

        {/* 壓瘡率 */}
        <section className="card">
          <div className="list-head"><h2><Icon name="wound" /> {t('statistics.evaluation.wound')}</h2></div>
          <div className="dash-stats">
            <StatCard icon="wound" tone="danger" label={t('statistics.evaluation.total')} value={String(w.total)} note={note(wound.live)} />
            <StatCard icon="residents" tone="blue" label={t('statistics.evaluation.distinctPatients')} value={String(w.distinctPatients)} note={note(wound.live)} />
            <StatCard icon="chart" tone="pink" label={t('statistics.evaluation.avgPerPatient')} value={w.avgPerPatient.toFixed(1)} note={note(wound.live)} />
          </div>
          <div className="list-head" style={{ marginTop: 6 }}><h3 className="med-detail-sub">{t('statistics.evaluation.byStage')}</h3></div>
          {stageEntries.length === 0 ? (
            <p className="muted">{t('statistics.evaluation.noData')}</p>
          ) : (
            <table className="compare-table">
              <thead><tr><th>{t('statistics.evaluation.stage')}</th><th>{t('statistics.evaluation.count')}</th></tr></thead>
              <tbody>
                {stageEntries.map(([stage, count]) => (
                  <tr key={stage}><td>{stage}</td><td>{count}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="statcard-note" style={{ marginTop: 8 }}>{note(wound.live)}</p>
        </section>
      </div>
    </div>
  );
}
