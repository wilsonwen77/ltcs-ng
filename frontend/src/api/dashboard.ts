// 照護總覽彙總 API：一次取得當日水分/血糖/翻身/住民重點指標（唯讀）。
// 走後端 BFF /dashboard/summary（機構層 user scope）；失敗一律丟，由頁層退示意值。
import { API_BASE } from '../config';

export interface GlucoseDayPoint {
  date: string;
  avgMgdl: number | null;
  count: number;
}

export interface ConditionDistribution {
  critical: number;
  watch: number;
  stable: number;
}

export interface DashboardSummary {
  asOf: string;
  residents: { total: number };
  fluidIntake: { todayTotalMl: number; count: number };
  glucose: { latestMgdl: number | null; latestAt: string | null; weeklyTrend: GlucoseDayPoint[] };
  reposition: { todayCount: number };
  conditionDistribution: ConditionDistribution;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 取照護總覽彙總。失敗（後端不可用/403/非法回應）一律丟，頁層 catch 後顯示示意值。 */
export async function getDashboardSummary(): Promise<DashboardSummary> {
  const res = await fetch(`${API_BASE}/dashboard/summary`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`dashboard: summary ${res.status}`);
  let body: Record<string, unknown>;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error('dashboard: summary 回應無效');
  }
  const residents = body.residents as { total?: unknown } | undefined;
  const fluid = body.fluidIntake as { todayTotalMl?: unknown; count?: unknown } | undefined;
  const glu = body.glucose as { latestMgdl?: unknown; latestAt?: unknown; weeklyTrend?: unknown } | undefined;
  const repo = body.reposition as { todayCount?: unknown } | undefined;
  const dist = body.conditionDistribution as { critical?: unknown; watch?: unknown; stable?: unknown } | undefined;
  const trendRaw = Array.isArray(glu?.weeklyTrend) ? (glu!.weeklyTrend as unknown[]) : [];
  const weeklyTrend: GlucoseDayPoint[] = trendRaw.map((d) => {
    const p = d as { date?: unknown; avgMgdl?: unknown; count?: unknown };
    return {
      date: typeof p.date === 'string' ? p.date : '',
      avgMgdl: numOrNull(p.avgMgdl),
      count: num(p.count),
    };
  });
  return {
    asOf: typeof body.asOf === 'string' ? body.asOf : '',
    residents: { total: num(residents?.total) },
    fluidIntake: { todayTotalMl: num(fluid?.todayTotalMl), count: num(fluid?.count) },
    glucose: {
      latestMgdl: numOrNull(glu?.latestMgdl),
      latestAt: typeof glu?.latestAt === 'string' ? glu.latestAt : null,
      weeklyTrend,
    },
    reposition: { todayCount: num(repo?.todayCount) },
    conditionDistribution: {
      critical: num(dist?.critical),
      watch: num(dist?.watch),
      stable: num(dist?.stable),
    },
  };
}
