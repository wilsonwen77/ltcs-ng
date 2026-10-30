// 照護總覽儀表板（粉藍）。住民數＋安全告警為真實資料；水分/血糖/翻身/完成度/趨勢為示意，待接彙總 API。
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { listCases } from '../api/cases';
import { listLocationBoard, type LocationAlertRow } from '../api/location';
import StatCard from '../components/StatCard';
import Icon from '../components/Icon';
import { RadialGauge, AreaChart, Donut } from '../components/charts';

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const SEV_COLOR: Record<string, string> = { critical: 'var(--danger)', warning: 'var(--warn)', info: 'var(--ok)' };

export default function DashboardPage() {
  const { t } = useTranslation();
  const [residents, setResidents] = useState<number | null>(null);
  const [alerts, setAlerts] = useState<LocationAlertRow[]>([]);
  const [alertsErr, setAlertsErr] = useState(false);

  useEffect(() => {
    let live = true;
    listCases(undefined).then((cs) => { if (live) setResidents(cs.length); }).catch(() => { if (live) setResidents(null); });
    listLocationBoard().then((r) => { if (live) setAlerts(r); }).catch(() => { if (live) setAlertsErr(true); });
    return () => { live = false; };
  }, []);

  const critical = alerts.filter((a) => a.severity === 'critical').length;
  // 示意趨勢（待接彙總 API）
  const glucoseTrend = [118, 124, 120, 132, 128, 122, 126];

  return (
    <div className="intake-page dashboard-page">
      <div className="dash-head"><h1>{t('dashboard.title')}</h1></div>
      <p className="dash-note">{t('dashboard.note')}</p>

      <div className="dash-stats">
        <StatCard icon="fluid" tone="pink" label={t('dashboard.water')} value="1,420" unit="mL"
          trend="+12%" trendUp note={t('dashboard.sample')} spark={[12, 10, 14, 11, 15, 13, 16]} />
        <StatCard icon="glucose" tone="blue" label={t('dashboard.glucose')} value="128" unit="mg/dL"
          trend="-6%" trendUp={false} note={t('dashboard.sample')} spark={[14, 11, 15, 12, 13, 16, 12]} />
        <StatCard icon="reposition" tone="pink" label={t('dashboard.reposition')} value="6" unit="/ 8"
          trend="+25%" trendUp note={t('dashboard.sample')} spark={[8, 11, 9, 13, 10, 12, 14]} />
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
            labels={['一', '二', '三', '四', '五', '六', '日']} />
          <p className="statcard-note" style={{ marginTop: 6 }}>{t('dashboard.sample')}</p>
        </section>

        <section className="card">
          <div className="list-head"><h2><Icon name="residents" /> {t('dashboard.conditions')}</h2></div>
          <div className="dash-donut">
            <Donut
              total={residents ?? 0}
              centerTop={residents != null ? String(residents) : '—'}
              centerSub={t('dashboard.totalResidents')}
              segments={[
                { value: 67, color: '#7bace8' },
                { value: 21, color: '#f3a9c9' },
                { value: 8, color: 'var(--danger)' },
                { value: 4, color: 'var(--ok)' },
              ]}
            />
            <div className="dash-leg">
              <div className="row"><span className="dot" style={{ background: '#7bace8' }} />{t('dashboard.stable')}<b>67%</b></div>
              <div className="row"><span className="dot" style={{ background: '#f3a9c9' }} />{t('dashboard.watch')}<b>21%</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--danger)' }} />{t('dashboard.critical')}<b>8%</b></div>
              <div className="row"><span className="dot" style={{ background: 'var(--ok)' }} />{t('dashboard.improving')}<b>4%</b></div>
            </div>
          </div>
          <p className="statcard-note" style={{ marginTop: 8 }}>{t('dashboard.condNote')}</p>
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
