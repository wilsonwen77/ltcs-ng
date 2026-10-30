/**
 * 照護總覽彙總（Dashboard summary）子系統契約（唯讀聚合，M 級）。
 *
 * 用途：機構端「照護總覽」儀表板一次取得當日重點指標——水分攝取今日總量、
 * 血糖最新值與近 7 日趨勢、翻身今日次數、住民總數。純唯讀：不寫入、不碰 schema、
 * 不觸金流/認證。資料來源為既有三個 Observation 模組的專屬碼與 Patient；
 * 租戶隔離由 BFF 逐物件授權（TenantAuthzService.enforce）維持，與各 board 端點一致。
 *
 * 🔴 僅 user/system 層可用（機構總覽跨住民）；patient 層一律 403（與各 board 一致）。
 */
import { FLUID_INTAKE_CODE_SYSTEM, FLUID_INTAKE_CODE, ML_UNIT_CODE, UCUM_SYSTEM } from '../fluid-intake/fluid-intake.contract';
import { GLUCOSE_CODE_SYSTEM, GLUCOSE_CODE, MGDL_UNIT_CODE } from '../glucose/glucose.contract';
import { REPOSITION_CODE_SYSTEM, REPOSITION_CODE } from '../reposition/reposition.contract';

/** 日界時區：Asia/Taipei（UTC+8）。長照服務在台灣，當日/趨勢以台北日曆日為界。 */
export const DASHBOARD_TZ_OFFSET_MIN = 8 * 60;

/** 血糖週趨勢天數（含今日）。 */
export const DASHBOARD_TREND_DAYS = 7;

/**
 * 彙總讀取的三個來源專屬碼（system+code），與各模組契約一致、集中於此一處維護。
 * 有量值者附 UCUM 單位（ucumSystem+unitCode），聚合前硬驗單位，杜絕外部資料以 L/mmol/L 等
 * 錯誤單位被誤加總（Minor 2）。reposition 僅計次、無量值單位。
 */
export const DASHBOARD_SOURCES = {
  fluid: { system: FLUID_INTAKE_CODE_SYSTEM, code: FLUID_INTAKE_CODE, ucumSystem: UCUM_SYSTEM, unitCode: ML_UNIT_CODE },
  glucose: { system: GLUCOSE_CODE_SYSTEM, code: GLUCOSE_CODE, ucumSystem: UCUM_SYSTEM, unitCode: MGDL_UNIT_CODE },
  reposition: { system: REPOSITION_CODE_SYSTEM, code: REPOSITION_CODE },
} as const;

/**
 * HAPI Observation 查詢的 code 過濾字串（逗號 OR）：僅取本彙總關心的三個專屬碼，
 * 界定查詢規模、避免抓取全租戶全史 Observation。BFF 仍逐筆以 isSource 複驗。
 */
export const DASHBOARD_OBS_CODE_FILTER = [
  `${DASHBOARD_SOURCES.fluid.system}|${DASHBOARD_SOURCES.fluid.code}`,
  `${DASHBOARD_SOURCES.glucose.system}|${DASHBOARD_SOURCES.glucose.code}`,
  `${DASHBOARD_SOURCES.reposition.system}|${DASHBOARD_SOURCES.reposition.code}`,
].join(',');

/**
 * 查詢時間下界：近 7 日視窗（含今日）的台北日曆日起點，回 `geYYYY-MM-DDT00:00:00+08:00`
 * 供 HAPI `date=` 參數界定查詢規模。所有當前指標（今日水分/翻身、7 日血糖）都落在此窗內。
 */
export function dashboardSinceParam(nowIso: string): string {
  const firstDay = taipeiTrendDays(nowIso)[0]; // 最舊的一天（含今日往回 6 天）
  return `ge${firstDay}T00:00:00+08:00`;
}

/** 血糖單日彙總點。 */
export interface GlucoseDayPoint {
  /** 台北日曆日 YYYY-MM-DD。 */
  date: string;
  /** 當日平均血糖（mg/dL，四捨五入整數）；當日無量測為 null。 */
  avgMgdl: number | null;
  /** 當日量測筆數。 */
  count: number;
}

/**
 * 住民狀況分佈：依每位住民「最高 active 問題嚴重度」分桶（Condition.severity）。
 * severe→critical、moderate→watch、其餘（mild/無嚴重度/無 active 問題）→stable。
 * 三桶相加＝住民總數（stable = 總數 − critical − watch）。
 */
export interface ConditionDistribution {
  critical: number;
  watch: number;
  stable: number;
}

/** 照護總覽彙總回應（唯讀）。 */
export interface DashboardSummary {
  /** 彙總產生時間（伺服器當下 ISO8601）。 */
  asOf: string;
  /** 住民總數（本租戶 Patient 計數）。 */
  residents: { total: number };
  /** 水分攝取：今日總量（毫升）與筆數。 */
  fluidIntake: { todayTotalMl: number; count: number };
  /** 血糖：最新值與近 7 日趨勢（含今日，舊→新）。 */
  glucose: { latestMgdl: number | null; latestAt: string | null; weeklyTrend: GlucoseDayPoint[] };
  /** 翻身：今日執行次數（跨住民）。 */
  reposition: { todayCount: number };
  /** 住民狀況分佈（依最高 active 問題嚴重度）。 */
  conditionDistribution: ConditionDistribution;
}

/** Condition 臨床狀態與嚴重度（供彙總判讀，與 condition 模組一致）。 */
export const CONDITION_CLINICAL_STATUS_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-clinical';
/** 嚴重度排序（數字越大越嚴重），供「取每位住民最高嚴重度」。 */
export const CONDITION_SEVERITY_RANK: Record<string, number> = { mild: 1, moderate: 2, severe: 3 };

/**
 * 以 Asia/Taipei（UTC+8）日曆日為界，回 YYYY-MM-DD；時間非法回 null。
 * 作法：把 UTC 瞬時 +8h 後取其 UTC 日期＝台北日曆日（與機器時區無關、可確定性測試）。
 */
export function taipeiDateKey(iso: unknown): string | null {
  if (typeof iso !== 'string' || iso === '') return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + DASHBOARD_TZ_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/**
 * 回「含今日、往回 DASHBOARD_TREND_DAYS 天」的台北日曆日 key 陣列（舊→新）。
 * @param nowIso 基準時間（預設伺服器當下）。
 */
export function taipeiTrendDays(nowIso: string, days = DASHBOARD_TREND_DAYS): string[] {
  const todayMs = Date.parse(nowIso);
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = new Date(todayMs + DASHBOARD_TZ_OFFSET_MIN * 60_000 - i * 86_400_000).toISOString().slice(0, 10);
    keys.push(k);
  }
  return keys;
}
