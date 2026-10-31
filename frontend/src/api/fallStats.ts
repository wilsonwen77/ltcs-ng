// 跌倒率月統計 API（Batch 9 評鑑核心指標）。唯讀 GET /fall-stats/monthly?month=YYYY-MM；
// 形狀對齊 p0b 定稿（commit 3f57611）：byInjuryLevel{none,minor,major}、uniquePatients、avgPerPatient number|null。
// 失敗一律丟，頁層 graceful fallback 退示意值。
import { API_BASE } from '../config';

export interface FallInjuryLevelBreakdown {
  none: number;
  minor: number;
  major: number;
}

export interface FallStatsMonthly {
  month: string;
  asOf: string;
  total: number;
  byInjuryLevel: FallInjuryLevelBreakdown;
  uniquePatients: number;
  /** 0 住民時後端回 null（避免除以零誤導）。 */
  avgPerPatient: number | null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export async function getFallStatsMonthly(month: string): Promise<FallStatsMonthly> {
  const res = await fetch(`${API_BASE}/fall-stats/monthly?month=${encodeURIComponent(month)}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`fall-stats: monthly ${res.status}`);
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error('fall-stats: monthly 回應無效');
  }
  const lvl = body.byInjuryLevel as { none?: unknown; minor?: unknown; major?: unknown } | undefined;
  return {
    month: typeof body.month === 'string' ? body.month : month,
    asOf: typeof body.asOf === 'string' ? body.asOf : '',
    total: num(body.total),
    byInjuryLevel: { none: num(lvl?.none), minor: num(lvl?.minor), major: num(lvl?.major) },
    uniquePatients: num(body.uniquePatients),
    avgPerPatient: numOrNull(body.avgPerPatient),
  };
}
