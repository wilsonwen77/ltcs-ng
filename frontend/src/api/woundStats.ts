// 壓瘡率月統計 API（Batch 9 評鑑核心指標）。唯讀 GET /wound-stats/monthly?month=YYYY-MM；
// 形狀對齊 p0b 定稿（commit 3f57611）：byStage 七鍵 NPUAP 分期、uniquePatients、avgPerPatient number|null。
// 分期鍵由後端定（stage-1..4 / unstageable / deep-tissue-injury / healed），前端動態呈現、不臆造。
import { API_BASE } from '../config';

export interface WoundStatsMonthly {
  month: string;
  asOf: string;
  total: number;
  /** NPUAP 分期 → 件數；分期鍵由後端定、前端動態呈現。 */
  byStage: Record<string, number>;
  uniquePatients: number;
  avgPerPatient: number | null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export async function getWoundStatsMonthly(month: string): Promise<WoundStatsMonthly> {
  const res = await fetch(`${API_BASE}/wound-stats/monthly?month=${encodeURIComponent(month)}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`wound-stats: monthly ${res.status}`);
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error('wound-stats: monthly 回應無效');
  }
  const stageRaw = body.byStage && typeof body.byStage === 'object' && !Array.isArray(body.byStage)
    ? (body.byStage as Record<string, unknown>)
    : {};
  const byStage: Record<string, number> = {};
  for (const [k, v] of Object.entries(stageRaw)) {
    if (typeof v === 'number' && Number.isFinite(v)) byStage[k] = v;
  }
  return {
    month: typeof body.month === 'string' ? body.month : month,
    asOf: typeof body.asOf === 'string' ? body.asOf : '',
    total: num(body.total),
    byStage,
    uniquePatients: num(body.uniquePatients),
    avgPerPatient: numOrNull(body.avgPerPatient),
  };
}
