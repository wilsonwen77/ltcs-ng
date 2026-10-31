// 壓瘡率月統計 API（Batch 9 評鑑核心指標）。唯讀 GET /wound-stats/monthly?month=YYYY-MM；
// 與 fall-stats 同形狀，傷害分布改為 NPUAP 分期 byStage（分期鍵依 p0b 定稿、此處動態解析不寫死）。
import { API_BASE } from '../config';

export interface WoundStatsMonthly {
  month: string;
  asOf: string;
  total: number;
  /** NPUAP 分期 → 件數；分期鍵由後端定，前端動態呈現、不臆造分期。 */
  byStage: Record<string, number>;
  distinctPatients: number;
  avgPerPatient: number;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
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
    distinctPatients: num(body.distinctPatients),
    avgPerPatient: num(body.avgPerPatient),
  };
}
