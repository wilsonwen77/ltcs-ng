// 跌倒率月統計 API（Batch 9 評鑑核心指標）。唯讀 GET /fall-stats/monthly?month=YYYY-MM；
// 命名沿用 /<模組>-stats/monthly 既定樣式。失敗一律丟，頁層 graceful fallback 退示意值。
// 最終回應形狀以 p0b 定稿為準；此處防禦性解析，形狀微調成本低。
import { API_BASE } from '../config';

export interface FallInjuryBreakdown {
  none: number;
  minor: number;
  severe: number;
}

export interface FallStatsMonthly {
  month: string;
  asOf: string;
  total: number;
  byInjury: FallInjuryBreakdown;
  distinctPatients: number;
  avgPerPatient: number;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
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
  const inj = body.byInjury as { none?: unknown; minor?: unknown; severe?: unknown } | undefined;
  return {
    month: typeof body.month === 'string' ? body.month : month,
    asOf: typeof body.asOf === 'string' ? body.asOf : '',
    total: num(body.total),
    byInjury: { none: num(inj?.none), minor: num(inj?.minor), severe: num(inj?.severe) },
    distinctPatients: num(body.distinctPatients),
    avgPerPatient: num(body.avgPerPatient),
  };
}
