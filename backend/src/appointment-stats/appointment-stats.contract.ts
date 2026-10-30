/**
 * 排班月統計（Appointment stats）子系統契約（唯讀聚合，M 級）。
 *
 * 用途：機構端針對「排班／服務預約（Appointment）」模組，取得某台北月份的即時營運彙總——
 * 各狀態計數、各服務類型計數、完成率、服務住民數/照服員數。純唯讀：不寫入、不碰 schema、
 * 不觸金流/認證。此為 Appointment 模組的即時計算視圖（不同於 Batch9 Measure/MeasureReport
 * 的指標文件 CRUD；此處即時聚合排班資料，不落地報表文件）。
 * 租戶隔離由 BFF 逐物件授權（TenantAuthzService.enforce）維持，與 dashboard/各 board 一致。
 *
 * 🔴 僅 user/system 層可用（機構統計跨住民）；patient 層一律 403。
 * 🔴 純統計、無金額欄位，絕不碰請款/給付/申報（B7 待 Wilson）。
 */
import {
  APPOINTMENT_PROFILE,
  APPOINTMENT_SERVICE_SYSTEM,
  APPOINTMENT_SERVICES,
  APPOINTMENT_STATUSES,
  AppointmentService,
  AppointmentStatus,
} from '../appointment/appointment.contract';

export { APPOINTMENT_PROFILE, APPOINTMENT_SERVICE_SYSTEM, APPOINTMENT_SERVICES, APPOINTMENT_STATUSES };
export type { AppointmentService, AppointmentStatus };

/** 月界時區：Asia/Taipei（UTC+8）。統計以台北曆月為界。 */
export const APPT_STATS_TZ_OFFSET_MIN = 8 * 60;

/** 服務類型桶（白名單＋未指定）。 */
export const APPT_STATS_SERVICE_BUCKETS = [...APPOINTMENT_SERVICES, 'unspecified'] as const;
export type ApptStatsServiceBucket = (typeof APPT_STATS_SERVICE_BUCKETS)[number];

/** 「完成率」分母所採計的「已結束」狀態（完成／取消／未到）。 */
export const APPT_STATS_TERMINAL_STATUSES: readonly AppointmentStatus[] = ['fulfilled', 'cancelled', 'noshow'];

/** 排班月統計回應（唯讀）。 */
export interface AppointmentMonthlyStats {
  /** 統計月份（台北曆月 YYYY-MM）。 */
  month: string;
  /** 彙總產生時間（伺服器當下 ISO8601）。 */
  asOf: string;
  /** 該月 ltcs 預約總數（以 start 落在該台北月為準）。 */
  total: number;
  /** 各狀態計數（6 狀態皆列，無者為 0）。 */
  byStatus: Record<AppointmentStatus, number>;
  /** 各服務類型計數（白名單＋unspecified，皆列）。 */
  byService: Record<ApptStatsServiceBucket, number>;
  /**
   * 完成率：fulfilled / (fulfilled + cancelled + noshow)，四捨五入至小數 2 位（0~1）；
   * 分母為 0（該月無已結束預約）時為 null。
   */
  completionRate: number | null;
  /** 該月被服務的不重複住民數。 */
  uniquePatients: number;
  /** 該月投入的不重複照服員數。 */
  uniquePractitioners: number;
}

/**
 * 以 Asia/Taipei（UTC+8）曆月為界，回 YYYY-MM；時間非法回 null。
 * 作法：把 UTC 瞬時 +8h 後取其 UTC 年月＝台北曆月（與機器時區無關、可確定性測試）。
 */
export function taipeiMonthKey(iso: unknown): string | null {
  if (typeof iso !== 'string' || iso === '') return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + APPT_STATS_TZ_OFFSET_MIN * 60_000).toISOString().slice(0, 7);
}

/** 驗證 month 參數格式 YYYY-MM（01~12）；非法回 null。 */
export function validateMonthParam(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return null;
  return m;
}

/** 空計數初值（6 狀態）。 */
export function zeroStatusCounts(): Record<AppointmentStatus, number> {
  const out = {} as Record<AppointmentStatus, number>;
  for (const s of APPOINTMENT_STATUSES) out[s] = 0;
  return out;
}

/** 空計數初值（服務桶）。 */
export function zeroServiceCounts(): Record<ApptStatsServiceBucket, number> {
  const out = {} as Record<ApptStatsServiceBucket, number>;
  for (const s of APPT_STATS_SERVICE_BUCKETS) out[s] = 0;
  return out;
}
