// 機構統計 API（Batch 9，唯讀、純統計無金額）。走後端 BFF /statistics/*（機構層 user scope）；
// 失敗一律丟，由頁層 catch 後退示意值（比照 dashboard.ts）。p0b 端點 contract 確認後即對齊。
import { API_BASE } from '../config';

export interface UnitOccupancy {
  unit: string;
  total: number;
  occupied: number;
}

export interface OccupancyStats {
  asOf: string;
  beds: { total: number; occupied: number; available: number };
  /** 入住率 0..1。 */
  occupancyRate: number;
  byUnit: UnitOccupancy[];
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * 取機構入住率／床位占用。失敗（後端不可用/403/非法回應）一律丟，頁層 catch 後顯示示意值。
 * 防禦性解析：缺 available 由 total-occupied 推算；缺 occupancyRate 由 occupied/total 推算。
 */
export async function getOccupancyStats(): Promise<OccupancyStats> {
  const res = await fetch(`${API_BASE}/statistics/occupancy`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`statistics: occupancy ${res.status}`);
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error('statistics: occupancy 回應無效');
  }
  const beds = body.beds as { total?: unknown; occupied?: unknown; available?: unknown } | undefined;
  const byUnitRaw = Array.isArray(body.byUnit) ? (body.byUnit as unknown[]) : [];
  const byUnit: UnitOccupancy[] = byUnitRaw
    .map((u) => {
      const p = u as { unit?: unknown; total?: unknown; occupied?: unknown };
      return { unit: typeof p.unit === 'string' ? p.unit : '', total: num(p.total), occupied: num(p.occupied) };
    })
    .filter((u) => u.unit !== '');
  const total = num(beds?.total);
  const occupied = num(beds?.occupied);
  const available = beds?.available != null ? num(beds.available) : Math.max(0, total - occupied);
  const occupancyRate = typeof body.occupancyRate === 'number' && Number.isFinite(body.occupancyRate)
    ? body.occupancyRate
    : (total > 0 ? occupied / total : 0);
  return { asOf: typeof body.asOf === 'string' ? body.asOf : '', beds: { total, occupied, available }, occupancyRate, byUnit };
}
