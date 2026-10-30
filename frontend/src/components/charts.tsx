// 原創輕量 SVG 圖表元件（無第三方依賴）：Sparkline／RadialGauge／AreaChart／Donut。
// 皆為原創幾何繪製，供照護儀表板使用。

/** 迷你趨勢線（統計卡底部）。 */
export function Sparkline({ data, color = 'currentColor', width = 120, height = 34 }: {
  data: number[]; color?: string; width?: number; height?: number;
}) {
  if (data.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const min = Math.min(...data), max = Math.max(...data), span = max - min || 1;
  const step = width / (data.length - 1);
  const pts = data.map((v, i) => [i * step, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" aria-hidden="true" preserveAspectRatio="none">
      <path d={d} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 半圓環形儀表（照護完成度%）。 */
export function RadialGauge({ value, size = 180, label }: { value: number; size?: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  const r = size / 2 - 14;
  const cx = size / 2, cy = size / 2;
  // 半圓：180°(左)→0°(右)
  const a0 = Math.PI, a1 = Math.PI * (1 - pct / 100);
  const p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
  const p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
  const large = pct > 50 ? 1 : 0;
  const trackD = `M ${cx - r} ${cy} A ${r} ${r} 0 1 1 ${cx + r} ${cy}`;
  const valD = `M ${p0[0].toFixed(1)} ${p0[1].toFixed(1)} A ${r} ${r} 0 ${large} 1 ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
  return (
    <svg width={size} height={size / 2 + 20} viewBox={`0 0 ${size} ${size / 2 + 20}`} role="img" aria-label={`${label ?? ''} ${pct}%`}>
      <defs>
        <linearGradient id="gauge-grad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f3a9c9" /><stop offset="1" stopColor="#8bb9f0" />
        </linearGradient>
      </defs>
      <path d={trackD} fill="none" stroke="var(--surface-2)" strokeWidth="14" strokeLinecap="round" />
      <path d={valD} fill="none" stroke="url(#gauge-grad)" strokeWidth="14" strokeLinecap="round" />
      <text x={cx} y={cy - 2} textAnchor="middle" fontSize={size * 0.17} fontWeight="800" fill="var(--text)">{pct}%</text>
      {label && <text x={cx} y={cy + 16} textAnchor="middle" fontSize={size * 0.08} fill="var(--text-muted)">{label}</text>}
    </svg>
  );
}

/** 面積趨勢圖（血糖趨勢）。 */
export function AreaChart({ data, color = '#5b8def', width = 460, height = 180, labels }: {
  data: number[]; color?: string; width?: number; height?: number; labels?: string[];
}) {
  if (data.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const pad = { l: 8, r: 8, t: 10, b: labels ? 22 : 8 };
  const w = width - pad.l - pad.r, h = height - pad.t - pad.b;
  const min = Math.min(...data), max = Math.max(...data), span = max - min || 1;
  const step = w / (data.length - 1);
  const xy = data.map((v, i) => [pad.l + i * step, pad.t + h - ((v - min) / span) * h] as const);
  const line = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const area = `${line} L ${xy[xy.length - 1][0].toFixed(1)} ${pad.t + h} L ${xy[0][0].toFixed(1)} ${pad.t + h} Z`;
  const gid = `area-grad-${color.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="trend chart" preserveAspectRatio="none" style={{ maxWidth: '100%' }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {labels && xy.map((p, i) => (
        <text key={i} x={p[0]} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--text-muted)">{labels[i]}</text>
      ))}
    </svg>
  );
}

/** 環圈圖（住民狀況分佈）。segments: [{value,color,label}]；center 顯示總數。 */
export function Donut({ segments, total, centerTop, centerSub, size = 150, thickness = 22 }: {
  segments: { value: number; color: string; label?: string }[];
  total: number; centerTop?: string; centerSub?: string; size?: number; thickness?: number;
}) {
  const r = size / 2 - thickness / 2;
  const c = 2 * Math.PI * r;
  const sum = segments.reduce((a, s) => a + s.value, 0) || 1;
  let offset = 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="distribution">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={thickness} />
      {segments.map((s, i) => {
        const len = (s.value / sum) * c;
        const el = (
          <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={thickness}
            strokeDasharray={`${len.toFixed(1)} ${(c - len).toFixed(1)}`} strokeDashoffset={(-offset).toFixed(1)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} strokeLinecap="butt" />
        );
        offset += len;
        return el;
      })}
      <text x={size / 2} y={size / 2 - 2} textAnchor="middle" fontSize={size * 0.2} fontWeight="800" fill="var(--text)">{centerTop ?? total}</text>
      <text x={size / 2} y={size / 2 + 16} textAnchor="middle" fontSize={size * 0.08} fill="var(--text-muted)">{centerSub ?? ''}</text>
    </svg>
  );
}
