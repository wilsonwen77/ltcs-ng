// 機構統計／評鑑視圖（Batch 9）。段1：入住率／床位占用。
// 沿用既有 StatCard＋charts（無第三方）；接 /statistics/occupancy，失敗優雅退示意值（標「示意資料」）。
// 後續輪擴充：服務量、評鑑核心指標（跌倒率/壓瘡率）。
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getOccupancyStats, type OccupancyStats } from '../api/statistics';
import StatCard from '../components/StatCard';
import Icon from '../components/Icon';
import { RadialGauge } from '../components/charts';

// 示意資料（後端未綠時的骨架佔位；明確標示、不混充真實）。
const SAMPLE: OccupancyStats = {
  asOf: '',
  beds: { total: 120, occupied: 103, available: 17 },
  occupancyRate: 0.858,
  byUnit: [
    { unit: '1F 失智專區', total: 30, occupied: 28 },
    { unit: '2F 一般長照', total: 45, occupied: 39 },
    { unit: '3F 一般長照', total: 45, occupied: 36 },
  ],
};

export default function StatisticsPage() {
  const { t } = useTranslation();
  const [stats, setStats] = useState<OccupancyStats | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let alive = true;
    getOccupancyStats()
      .then((s) => { if (alive) { setStats(s); setLive(true); } })
      .catch(() => { if (alive) { setStats(SAMPLE); setLive(false); } }); // 後端未綠/失敗→示意值，不阻斷畫面
    return () => { alive = false; };
  }, []);

  const s = stats ?? SAMPLE;
  const ratePct = Math.round(s.occupancyRate * 100);
  const bedUnit = t('statistics.occupancy.bedUnit');
  const note = stats ? (live ? t('statistics.live') : t('statistics.sample')) : t('statistics.loading');

  return (
    <div className="intake-page dashboard-page statistics-page">
      <div className="dash-head"><h1>{t('statistics.title')}</h1></div>
      <p className="dash-note">{t('statistics.occupancy.intro')}</p>

      <div className="dash-stats">
        <StatCard icon="chart" tone="blue" label={t('statistics.occupancy.rate')} value={String(ratePct)} unit="%" note={note} />
        <StatCard icon="home" tone="pink" label={t('statistics.occupancy.total')} value={String(s.beds.total)} unit={bedUnit} note={note} />
        <StatCard icon="residents" tone="blue" label={t('statistics.occupancy.occupied')} value={String(s.beds.occupied)} unit={bedUnit} note={note} />
        <StatCard icon="home" tone="pink" label={t('statistics.occupancy.available')} value={String(s.beds.available)} unit={bedUnit} note={note} />
      </div>

      <div className="dash-grid">
        <section className="card">
          <div className="list-head"><h2><Icon name="chart" /> {t('statistics.occupancy.gaugeTitle')}</h2></div>
          <div className="dash-gauge">
            <RadialGauge value={ratePct} size={190} label={t('statistics.occupancy.rate')} />
            <div className="dash-gauge-sub">
              {t('statistics.occupancy.occVsTotal', { occupied: s.beds.occupied, total: s.beds.total })}
              <br /><span className="statcard-note">{note}</span>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="list-head"><h2><Icon name="residents" /> {t('statistics.occupancy.byUnit')}</h2></div>
          {s.byUnit.length === 0 ? (
            <p className="muted">{t('statistics.occupancy.noUnit')}</p>
          ) : (
            <table className="compare-table">
              <thead>
                <tr>
                  <th>{t('statistics.occupancy.unit')}</th>
                  <th>{t('statistics.occupancy.occupied')}</th>
                  <th>{t('statistics.occupancy.total')}</th>
                  <th>{t('statistics.occupancy.rate')}</th>
                </tr>
              </thead>
              <tbody>
                {s.byUnit.map((u) => {
                  const pct = u.total > 0 ? Math.round((u.occupied / u.total) * 100) : 0;
                  return (
                    <tr key={u.unit}>
                      <td>{u.unit}</td>
                      <td>{u.occupied}</td>
                      <td>{u.total}</td>
                      <td><span className={`flag ${pct >= 90 ? 'out' : 'in'}`}>{pct}%</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="statcard-note" style={{ marginTop: 8 }}>{note}</p>
        </section>
      </div>
    </div>
  );
}
