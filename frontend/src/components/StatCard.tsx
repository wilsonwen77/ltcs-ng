// 粉彩漸層統計卡：圖標晶片＋標籤＋大數字＋單位＋%趨勢箭頭＋底部 sparkline。
import Icon, { type IconName } from './Icon';
import { Sparkline } from './charts';

export type StatTone = 'pink' | 'blue' | 'danger';

export default function StatCard({
  icon, label, value, unit, trend, trendUp, tone = 'pink', spark, note,
}: {
  icon: IconName;
  label: string;
  value: string;
  unit?: string;
  trend?: string;       // 例 "+12%"
  trendUp?: boolean;    // true=上升(綠)、false=下降(紅)
  tone?: StatTone;
  spark?: number[];
  note?: string;        // 例 "vs. 昨日"
}) {
  const sparkColor = tone === 'blue' ? '#5b8def' : tone === 'danger' ? '#e06b7a' : '#e58bb3';
  return (
    <div className={`statcard tone-${tone}`}>
      <div className="statcard-top">
        <span className="statcard-ic"><Icon name={icon} /></span>
        <span className="statcard-label">{label}</span>
      </div>
      <div className="statcard-value">
        {value}{unit && <span className="statcard-unit">{unit}</span>}
      </div>
      <div className="statcard-foot">
        {trend && (
          <span className={`statcard-trend ${trendUp ? 'up' : 'down'}`}>
            <span aria-hidden="true">{trendUp ? '▲' : '▼'}</span> {trend}
          </span>
        )}
        {note && <span className="statcard-note">{note}</span>}
      </div>
      {spark && spark.length > 1 && (
        <div className="statcard-spark"><Sparkline data={spark} color={sparkColor} width={200} height={32} /></div>
      )}
    </div>
  );
}
