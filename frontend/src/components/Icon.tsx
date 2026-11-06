// 原創 inline SVG 線性圖標集（24x24、stroke=currentColor、圓角線端）。
// 全為原創幾何線條，不含任何第三方品牌/角色。未對應名稱時以 dot 作後備。
import type { CSSProperties } from 'react';

export type IconName =
  | 'home' | 'residents' | 'safety' | 'location' | 'medication'
  | 'assess' | 'careplan' | 'calendar' | 'health' | 'chart' | 'serviceRecord'
  | 'syringe' | 'vitals' | 'handover' | 'nutrition' | 'allergy' | 'conditions'
  | 'immunization' | 'wound' | 'fall' | 'reposition' | 'elimination' | 'fluid'
  | 'glucose' | 'hygiene' | 'charge' | 'restraint' | 'pain' | 'device' | 'alert' | 'dot';

// 每個圖標 = 一段或多段 path d（在 0 0 24 24 視窗內）。
const PATHS: Record<IconName, string[]> = {
  home: ['M3 11l9-7 9 7', 'M5 10v10h14V10', 'M10 20v-6h4v6'],
  residents: ['M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M3 20a6 6 0 0 1 12 0', 'M16 7h5M18.5 4.5v5'],
  safety: ['M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3z', 'M9 12l2 2 4-4'],
  location: ['M12 21c4-4 7-7.5 7-11a7 7 0 1 0-14 0c0 3.5 3 7 7 11z', 'M12 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  medication: ['M8 3h8M10 3v4M14 3v4', 'M7 7h10v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7z', 'M7 13h10'],
  assess: ['M8 4h8v3H8z', 'M6 6h2M16 6h2v14H6V6h2', 'M9 12l2 2 4-4'],
  careplan: ['M8 4h8v3H8z', 'M6 6h2M16 6h2v14H6V6h2', 'M9 12h6M9 16h4'],
  calendar: ['M4 6h16v15H4z', 'M4 10h16', 'M8 3v4M16 3v4'],
  health: ['M3 12h4l2-5 3 10 2-5h5', 'M20.5 8.5A4 4 0 0 0 14 6l-.0 0'],
  chart: ['M4 20V4', 'M4 20h16', 'M8 16v-4M12 16V8M16 16v-6'],
  serviceRecord: ['M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 13h5M10 17h5'],
  syringe: ['M14 4l6 6', 'M17 7l-8 8-4 1 1-4 8-8', 'M4 20l2-2'],
  vitals: ['M3 12h4l2-4 3 8 2-4h5'],
  handover: ['M4 8h12l-3-3M20 16H8l3 3'],
  nutrition: ['M5 4v6a3 3 0 0 0 6 0V4', 'M8 10v10', 'M17 4c-1.5 1-2 3-2 5s.5 3 2 4v7'],
  allergy: ['M12 3l9 16H3L12 3z', 'M12 10v4M12 17h.01'],
  conditions: ['M7 3h10v18l-5-3-5 3V3z', 'M10 8h4M10 12h4'],
  immunization: ['M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3z', 'M12 8v6M9 11h6'],
  wound: ['M4 9l5-5 11 11-5 5z', 'M9 9l6 6', 'M11 11l1 1M13 9l1 1M9 13l1 1'],
  fall: ['M9 4a1.6 1.6 0 1 0 0-.1z', 'M9 4.5l1.5 4.5M7 11l3-2 4 1 3 4', 'M5 20l4-2'],
  reposition: ['M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6', 'M3 18h18', 'M7 10V8a2 2 0 0 1 2-2h2'],
  elimination: ['M5 4h11v6a5.5 5.5 0 0 1-11 0V4z', 'M16 6h2a2 2 0 0 1 0 4h-2', 'M8 20l-1 2M14 20l1 2'],
  fluid: ['M12 3s5.5 6 5.5 10a5.5 5.5 0 0 1-11 0C6.5 9 12 3 12 3z'],
  glucose: ['M12 3s5 5.5 5 9a5 5 0 0 1-10 0c0-3.5 5-9 5-9z', 'M9.5 13.5l5-5'],
  hygiene: ['M6 3v6M6 9h10a0 0 0 0 1 0 0', 'M8 9a2 2 0 0 1 4 0', 'M7 13v1M10 15v1M13 13v1M16 15v1M9 18v1M14 18v1'],
  charge: ['M6 3h12v18l-3-2-3 2-3-2-3 2V3z', 'M9 8h6M9 12h6'],
  restraint: ['M7 8a3 3 0 0 1 6 0M11 8a3 3 0 0 1 6 0', 'M9 11v5M15 11v5', 'M6 16h12'],
  pain: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8 14s1.5-2 4-2 4 2 4 2', 'M9 9h.01M15 9h.01'],
  device: ['M8 8h8v8H8z', 'M5 10h3M5 14h3M16 10h3M16 14h3M10 5v3M14 5v3M10 16v3M14 16v3'],
  alert: ['M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9z', 'M13.5 21a2 2 0 0 1-3 0'],
  dot: ['M12 12h.01M8 12h.01M16 12h.01'],
};

// 單一 icon map 的全部名稱（T3：供覆蓋率/完整性測試使用）。
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export default function Icon({
  name, size = 22, className, style, strokeWidth = 1.75,
}: {
  name: IconName; size?: number; className?: string; style?: CSSProperties; strokeWidth?: number;
}) {
  const paths = PATHS[name] ?? PATHS.dot;
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}
