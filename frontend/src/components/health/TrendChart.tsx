// 跨期趨勢折線圖（內嵌 SVG，不加圖表依賴）：參考範圍帶 + 折線 + 超範圍點標色。
// 🔴 去敏：只呈現臨床量測（值/單位/日期）；不含任何患者身分。
// a11y：svg role=img + aria-label 摘要；另附 visually-hidden 資料表供螢幕報讀。
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import type { TrendSeries } from '../../api/healthReport';

const W = 640;
const H = 240;
const PAD = { top: 16, right: 16, bottom: 32, left: 48 };

export default function TrendChart({ series }: { series: TrendSeries }) {
  const { t } = useTranslation();
  const pts = series.points;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  // y 值域：同時涵蓋所有值「與」參考上下界（兩界皆納入上下界，避免單邊界時 band 畫出圖域）。
  const vals = pts.map((p) => p.value);
  const bounds = [series.low, series.high].filter((v): v is number => v !== null);
  const domainVals = [...vals, ...bounds];
  let yMin = domainVals.length ? Math.min(...domainVals) : 0;
  let yMax = domainVals.length ? Math.max(...domainVals) : 1;
  if (yMin === yMax) { yMin -= 1; yMax += 1; } // 單點或全等 → 給可視高度
  const span = yMax - yMin;
  yMin -= span * 0.1;
  yMax += span * 0.1;

  const xFor = (i: number) => (pts.length === 1 ? PAD.left + plotW / 2 : PAD.left + (i * plotW) / (pts.length - 1));
  const yFor = (v: number) => PAD.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  // 參考範圍帶（low/high 任一存在即畫；缺一邊夾到圖域邊界，並整體夾在繪圖區內）。
  const hasBand = series.low !== null || series.high !== null;
  const rawTop = series.high !== null ? yFor(series.high) : PAD.top;
  const rawBottom = series.low !== null ? yFor(series.low) : PAD.top + plotH;
  const bandY = Math.max(PAD.top, Math.min(rawTop, rawBottom));
  const bandH = Math.max(0, Math.min(PAD.top + plotH, Math.max(rawTop, rawBottom)) - bandY);

  const line = pts.map((p, i) => `${xFor(i)},${yFor(p.value)}`).join(' ');

  const latest = pts[pts.length - 1];
  const rangeText =
    series.low !== null && series.high !== null
      ? `${series.low}–${series.high} ${series.unit}`
      : series.high !== null
        ? `≤ ${series.high} ${series.unit}`
        : series.low !== null
          ? `≥ ${series.low} ${series.unit}`
          : t('healthReport.noRange');
  const ariaLabel = t('healthReport.chartAria', {
    name: series.display,
    unit: series.unit,
    count: pts.length,
    latest: latest ? `${latest.value} ${series.unit}` : '—',
    range: rangeText,
  });

  return (
    <figure className="trend-figure">
      <svg
        className="trend-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={ariaLabel}
        preserveAspectRatio="xMidYMid meet"
      >
        {/* 參考範圍帶 */}
        {hasBand && (
          <rect className="trend-band" x={PAD.left} y={bandY} width={plotW} height={bandH} />
        )}
        {/* y 軸上下界刻度 */}
        <line className="trend-axis" x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + plotH} />
        <line className="trend-axis" x1={PAD.left} y1={PAD.top + plotH} x2={PAD.left + plotW} y2={PAD.top + plotH} />
        <text className="trend-ytick" x={PAD.left - 6} y={PAD.top + 4} textAnchor="end">{round(yMax)}</text>
        <text className="trend-ytick" x={PAD.left - 6} y={PAD.top + plotH} textAnchor="end">{round(yMin)}</text>
        {/* 折線 */}
        {pts.length > 1 && <polyline className="trend-line" points={line} fill="none" />}
        {/* 資料點（超範圍標色） */}
        {pts.map((p, i) => (
          <circle
            key={p.effective}
            className={`trend-dot${p.inRange === false ? ' out' : ''}`}
            cx={xFor(i)}
            cy={yFor(p.value)}
            r={4}
          />
        ))}
        {/* x 軸日期標（首/末，避免擁擠） */}
        {pts.length > 0 && (
          <>
            <text className="trend-xtick" x={xFor(0)} y={H - 10} textAnchor="middle">{pts[0].effective}</text>
            {pts.length > 1 && (
              <text className="trend-xtick" x={xFor(pts.length - 1)} y={H - 10} textAnchor="middle">
                {pts[pts.length - 1].effective}
              </text>
            )}
          </>
        )}
      </svg>
      {/* 螢幕報讀用資料表（視覺隱藏） */}
      <table className="visually-hidden">
        <caption>{t('healthReport.tableCaption', { name: series.display, unit: series.unit })}</caption>
        <thead>
          <tr>
            <th>{t('healthReport.colDate')}</th>
            <th>{t('healthReport.colValue')}</th>
            <th>{t('healthReport.colFlag')}</th>
          </tr>
        </thead>
        <tbody>
          {pts.map((p) => (
            <tr key={p.effective}>
              <td>{p.effective}</td>
              <td>{p.value} {series.unit}</td>
              <td>{flagText(p.inRange, t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function round(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
function flagText(inRange: boolean | null, t: (k: ParseKeys) => string): string {
  if (inRange === null) return t('healthReport.flagNA');
  return inRange ? t('healthReport.inRange') : t('healthReport.outOfRange');
}
