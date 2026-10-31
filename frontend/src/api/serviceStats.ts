// 服務量月統計 API（Batch 9）。唯讀 GET /service-stats/monthly?month=YYYY-MM；
// 形狀對齊 p0b 定稿（commit 72f7ef7）：{ month, asOf, total, byActivity:Record<string,number>, distinctPatients }。
// byActivity 後端為固定 9 鍵全列（無者 0）；前端仍動態解析＋對未知鍵防禦性 fallback、不假設固定、不臆造。
// 失敗一律丟，頁層 graceful fallback 退示意值。
import { API_BASE } from '../config';

export interface ServiceStatsMonthly {
  month: string;
  asOf: string;
  total: number;
  /** 服務項目 → 件數；項目鍵由後端定、前端動態呈現。 */
  byActivity: Record<string, number>;
  distinctPatients: number;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export async function getServiceStatsMonthly(month: string): Promise<ServiceStatsMonthly> {
  const res = await fetch(`${API_BASE}/service-stats/monthly?month=${encodeURIComponent(month)}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`service-stats: monthly ${res.status}`);
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error('service-stats: monthly 回應無效');
  }
  const actRaw = body.byActivity && typeof body.byActivity === 'object' && !Array.isArray(body.byActivity)
    ? (body.byActivity as Record<string, unknown>)
    : {};
  const byActivity: Record<string, number> = {};
  for (const [k, v] of Object.entries(actRaw)) {
    if (typeof v === 'number' && Number.isFinite(v)) byActivity[k] = v;
  }
  return {
    month: typeof body.month === 'string' ? body.month : month,
    asOf: typeof body.asOf === 'string' ? body.asOf : '',
    total: num(body.total),
    byActivity,
    distinctPatients: num(body.distinctPatients),
  };
}
