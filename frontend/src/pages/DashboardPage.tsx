// 照護總覽儀表板（粉藍）。住民數＋安全告警＋水分/血糖/翻身為真實彙總（/dashboard/summary）；
// 完成度與狀況分佈比例仍為示意，待接排程/狀態彙總。彙總失敗時該三卡優雅退回示意值。
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listLocationBoard, type LocationAlertRow } from '../api/location';
import { getDashboardSummary, type DashboardSummary } from '../api/dashboard';
import StatCard from '../components/StatCard';
import Icon from '../components/Icon';
import { RadialGauge, AreaChart, Donut } from '../components/charts';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const SEV_COLOR: Record<string, string> = { critical: 'var(--danger)', warning: 'var(--warn)', info: 'var(--ok)' };
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** 台北日曆日 YYYY-MM-DD → 星期字（供週趨勢 X 軸標籤）。
 *  以該日曆日的 UTC 午夜 + getUTCDay 推算星期，結果不受瀏覽器本機時區影響。 */
function weekdayLabel(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAY[d.getUTCDay()];
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const [residents, setResidents] = useState<number | null>(null);
  const [alerts, setAlerts] = useState<LocationAlertRow[]>([]);
  const [alertsErr, setAlertsErr] = useState(false);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);

  useEffect(() => {
    let live = true;
    listCases(undefined).then((cs) => { if (live) setResidents(cs.length); }).catch(() => { if (live) setResidents(null); });
    listLocationBoard().then((r) => { if (live) setAlerts(r); }).catch(() => { if (live) setAlertsErr(true); });
    getDashboardSummary().then((s) => { if (live) setSummary(s); }).catch(() => { if (live) setSummary(null); });
    return () => { live = false; };
  }, []);

  const critical = alerts.filter((a) => a.severity === 'critical').length;
  const residentCount = summary?.residents.total ?? residents ?? 0;
  // 住民狀況分佈：有彙總用真實（依最高 active 問題嚴重度）；否則示意比例。
  const dist = summary?.conditionDistribution;
  const distTotal = dist ? dist.stable + dist.watch + dist.critical : 0;
  const distPct = (n: number) => (distTotal > 0 ? Math.round((n / distTotal) * 100) : 0);
  const liveNote = t('dashboard.alertsLive'); // 「即時」
  const sampleNote = t('dashboard.sample'); // 「示意資料」

  // 血糖週趨勢：有彙總用真實每日平均（無量測的日補 0 以成線）；否則退示意序列。
  const glucoseTrend = summary
    ? summary.glucose.weeklyTrend.map((d) => d.avgMgdl ?? 0)
    : [118, 124, 120, 132, 128, 122, 126];
  const glucoseTrendLabels = summary
    ? summary.glucose.weeklyTrend.map((d) => weekdayLabel(d.date))
    : ['一', '二', '三', '四', '五', '六', '日'];

  return (
    <div className="intake-page dashboard-page">
      <div className="dash-head"><h1>{t('dashboard.title')}</h1></div>
      <p className="dash-note">{t('dashboard.note')}</p>

      <div className="dash-stats">
        <StatCard icon="fluid" tone="pink" label={t('dashboard.water')}
          value={summary ? summary.fluidIntake.todayTotalMl.toLocaleString() : '1,420'} unit="mL"
          note={summary ? liveNote : sampleNote}
          spark={summary ? undefined : [12, 10, 14, 11, 15, 13, 16]} />
        <StatCard icon="glucose" tone="blue" label={t('dashboard.glucose')}
          value={summary ? (summary.glucose.latestMgdl != null ? String(summary.glucose.latestMgdl) : '—') : '128'} unit="mg/dL"
          note={summary ? liveNote : sampleNote}
          spark={summary ? summary.glucose.weeklyTrend.map((d) => d.avgMgdl ?? 0) : [14, 11, 15, 12, 13, 16, 12]} />
        <StatCard icon="reposition" tone="pink" label={t('dashboard.reposition')}
          value={summary ? String(summary.reposition.todayCount) : '6'} unit={summary ? '次' : '/ 8'}
          note={summary ? liveNote : sampleNote}
          spark={summary ? undefined : [8, 11, 9, 13, 10, 12, 14]} />
        <StatCard icon="alert" tone="danger" label={t('dashboard.alerts')} value={String(alerts.length)}
          note={alertsErr ? t('dashboard.alertsErr') : t('dashboard.alertsLive')} />
      </div>

      <div className="dash-grid">
        <section className="card">
          <div className="list-head"><h2><Icon name="assess" /> {t('dashboard.completion')}</h2></div>
          <div className="dash-gauge">
            <RadialGauge value={87} size={190} label={t('dashboard.onTrack')} />
            <div className="dash-gauge-sub">{t('dashboard.tasksDone', { done: 70, total: 80 })}<br /><span className="statcard-note">{t('dashboard.sample')}</span></div>
          </div>
        </section>

        <section className="card">
          <div className="list-head"><h2><Icon name="chart" /> {t('dashboard.glucoseTrend')}</h2></div>
          <AreaChart data={glucoseTrend} color="#5b8def" width={460} height={170}
            labels={glucoseTrendLabels} />
          <p className="statcard-note" style={{ marginTop: 6 }}>{summary ? liveNote : sampleNote}</p>
        </section>

        <section className="card">
          <div className="list-head"><h2><Icon name="residents" /> {t('dashboard.conditions')}</h2></div>
          <div className="dash-donut">
            <Donut
              total={residentCount}
              centerTop={residentCount > 0 ? String(residentCount) : '—'}
              centerSub={t('dashboard.totalResidents')}
              segments={dist ? [
                { value: dist.stable, color: '#7bace8' },
                { value: dist.watch, color: '#f3a9c9' },
                { value: dist.critical, color: 'var(--danger)' },
                { value: 0, color: 'var(--ok)' },
              ] : [
                { value: 67, color: '#7bace8' },
                { value: 21, color: '#f3a9c9' },
                { value: 8, color: 'var(--danger)' },
                { value: 4, color: 'var(--ok)' },
              ]}
            />
            <div className="dash-leg">
              <div className="row"><span className="dot" style={{ background: '#7bace8' }} />{t('dashboard.stable')}<b>{dist ? `${distPct(dist.stable)}%` : '67%'}</b></div>
              <div className="row"><span className="dot" style={{ background: '#f3a9c9' }} />{t('dashboard.watch')}<b>{dist ? `${distPct(dist.watch)}%` : '21%'}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--danger)' }} />{t('dashboard.critical')}<b>{dist ? `${distPct(dist.critical)}%` : '8%'}</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--ok)' }} />{t('dashboard.improving')}<b>{dist ? '0%' : '4%'}</b></div>
            </div>
          </div>
          <p className="statcard-note" style={{ marginTop: 8 }}>{dist ? liveNote : t('dashboard.condNote')}</p>
        </section>

        <section className="card">
          <div className="list-head"><h2><Icon name="safety" /> {t('dashboard.safetyTimeline')}</h2></div>
          {alertsErr ? (
            <p className="alert" role="alert">{t('dashboard.alertsErr')}</p>
          ) : alerts.length === 0 ? (
            <p className="muted">{t('dashboard.noAlerts')}</p>
          ) : (
            <div className="dash-tl">
              {alerts.slice(0, 6).map((a) => (
                <div className="it" key={a.id}>
                  <span className="d" style={{ background: SEV_COLOR[a.severity] }} />
                  <span className="ic" style={{ background: `color-mix(in srgb, ${SEV_COLOR[a.severity]} 14%, var(--surface))`, color: SEV_COLOR[a.severity] }}>
                    <Icon name={a.event === 'fall-suspected' ? 'fall' : a.event === 'sos' ? 'alert' : a.event === 'geofence-exit' ? 'location' : a.subjectKind === 'practitioner' ? 'residents' : 'reposition'} size={15} />
                  </span>
                  <div>
                    <div className="sev" style={{ color: SEV_COLOR[a.severity] }}>{t(`dashboard.sev.${a.severity}`)}</div>
                    <div className="t1">{t(`locationBoard.events.${a.event}`)}</div>
                    <div className="t2">{a.floor || a.zone ? `${a.floor ?? ''} ${a.zone ?? ''}`.trim() : ''}</div>
                  </div>
                  <span className="tm">{formatWhen(a.effectiveDateTime)}</span>
                </div>
              ))}
            </div>
          )}
          <p className="statcard-note" style={{ marginTop: 8 }}>{critical > 0 ? t('dashboard.criticalCount', { n: critical }) : t('dashboard.alertsLive')}</p>
        </section>
      </div>
    </div>
  );
}
