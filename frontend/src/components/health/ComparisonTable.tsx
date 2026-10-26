// 跨期比對表：各檢項「基期 → 最新」值、差值、趨勢箭頭、最新值在/超參考範圍旗標。
// 🔴 去敏：僅臨床量測；LOINC display／單位為資料、不翻譯（同 statusLabel 慣例）。
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import type { TrendSeries } from '../../api/healthReport';

export default function ComparisonTable({ series }: { series: TrendSeries[] }) {
  const { t } = useTranslation();
  return (
    <table className="compare-table" aria-label={t('healthReport.compareAria')}>
      <thead>
        <tr>
          <th>{t('healthReport.colItem')}</th>
          <th>{t('healthReport.colBaseline')}</th>
          <th>{t('healthReport.colLatest')}</th>
          <th>{t('healthReport.colDelta')}</th>
          <th>{t('healthReport.colRange')}</th>
          <th>{t('healthReport.colFlag')}</th>
        </tr>
      </thead>
      <tbody>
        {series.map((s) => {
          const dash = t('common.dash');
          const base = s.points[0];
          const latest = s.points[s.points.length - 1];
          const delta = latest && base ? latest.value - base.value : 0;
          // 方向箭頭僅示升/降/持平，不賦予臨床好壞語意色（升高未必是壞、降低未必是好）；
          // 臨床判讀由「參考範圍 in/out 旗標」承擔（依 referenceRange，臨床正確）。
          const arrow = delta > 0 ? '▲' : delta < 0 ? '▼' : '＝';
          const rangeText =
            s.low !== null && s.high !== null
              ? `${s.low}–${s.high} ${s.unit}`
              : s.high !== null
                ? `≤ ${s.high} ${s.unit}`
                : s.low !== null
                  ? `≥ ${s.low} ${s.unit}`
                  : dash;
          return (
            <tr key={s.key}>
              <th scope="row">{s.display}</th>
              <td>{base ? `${base.value} ${s.unit}` : dash}</td>
              <td>{latest ? `${latest.value} ${s.unit}` : dash}</td>
              <td className="delta">
                <span aria-hidden="true">{arrow}</span> {signed(delta)} {s.unit}
              </td>
              <td>{rangeText}</td>
              <td>
                <span className={`flag${latest?.inRange === false ? ' out' : latest?.inRange ? ' in' : ''}`}>
                  {flagText(latest?.inRange ?? null, t)}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function signed(n: number): string {
  const r = Number.isInteger(n) ? String(Math.abs(n)) : Math.abs(n).toFixed(1);
  return n > 0 ? `+${r}` : n < 0 ? `-${r}` : '0';
}
function flagText(inRange: boolean | null, t: (k: ParseKeys) => string): string {
  if (inRange === null) return t('healthReport.flagNA');
  return inRange ? t('healthReport.inRange') : t('healthReport.outOfRange');
}
