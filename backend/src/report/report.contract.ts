import { SERVICE_ACTIVITIES } from '../service-record/service-record.contract';

/**
 * 報表產生器（唯讀聚合）契約型別＋驗證/轉換輔助。子包 A6（program-envelope 子任務）。
 *
 * 範式鏡像 service-stats/fall-stats：唯讀、searchAll＋逐物件 enforce 租戶隔離、台北曆月邊界、
 * distinctPatients 只回計數（不外洩住民 id）。資料源＝service-record 寫入的 FHIR Procedure
 * （profile=LtcsServiceRecord、code 綁營運型活動白名單）。
 *
 * 🔴 紅線：純計數＋來源追溯，**無金額計算/費率/請款/申報匯出**。若未來要加請款金額欄位 → 停、回報控制 session。
 */

/** 可選報表欄位白名單（caller 以 `fields=` 挑選；未指定＝全部）。 */
export const REPORT_FIELDS = ['total', 'byActivity', 'distinctPatients', 'sources'] as const;
export type ReportField = (typeof REPORT_FIELDS)[number];

/** 匯出格式白名單（未指定＝json）。 */
export const REPORT_FORMATS = ['json', 'csv'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/**
 * 月報表（唯讀）。month/asOf/fields 一律回傳供追溯；其餘數值欄位依 `fields` 選擇性包含。
 * sources＝每個活動桶的「來源 Procedure resource id」清單，使每個計數可回溯到來源 FHIR resource
 * （只放 Procedure id，不放 Patient id；住民去識別以 distinctPatients 計數呈現）。
 */
export interface MonthlyReport {
  month: string; // YYYY-MM（台北曆月）
  asOf: string;
  fields: ReportField[];
  total?: number;
  byActivity?: Record<string, number>;
  distinctPatients?: number;
  sources?: Record<string, string[]>;
}

/**
 * 解析/驗證 `fields` 查詢參數。未提供→全欄位；含非白名單欄位→null（controller 回 400）。
 */
export function validateFields(raw: unknown): ReportField[] | null {
  if (raw === undefined || raw === null || raw === '') return [...REPORT_FIELDS];
  if (typeof raw !== 'string') return null;
  const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0) return null;
  const out: ReportField[] = [];
  for (const p of parts) {
    if (!(REPORT_FIELDS as readonly string[]).includes(p)) return null;
    if (!out.includes(p as ReportField)) out.push(p as ReportField);
  }
  return out;
}

/** 解析/驗證 `format` 查詢參數。未提供→json；非白名單→null（controller 回 400）。 */
export function validateFormat(raw: unknown): ReportFormat | null {
  if (raw === undefined || raw === null || raw === '') return 'json';
  if (typeof raw !== 'string') return null;
  if (!(REPORT_FORMATS as readonly string[]).includes(raw)) return null;
  return raw as ReportFormat;
}

/** 空活動計數初值（白名單皆列為 0；鍵來自 service-record 白名單，不臆造）。 */
export function zeroActivityCounts(): Record<string, number> {
  return SERVICE_ACTIVITIES.reduce((acc, activity) => {
    acc[activity] = 0;
    return acc;
  }, {} as Record<string, number>);
}

/** 空來源追溯初值（每活動桶一個空陣列）。 */
export function emptySources(): Record<string, string[]> {
  return SERVICE_ACTIVITIES.reduce((acc, activity) => {
    acc[activity] = [];
    return acc;
  }, {} as Record<string, string[]>);
}

/**
 * 將報表數值欄位轉 CSV（匯出格式）。欄位：`field,key,value`。
 * 只輸出已選的數值欄位；sources（id 清單、追溯細節）僅 JSON 格式提供，不混入 CSV 數值表。
 * value 皆為整數計數，無逗號/引號跳脫需求（純計數、無自由文字、無金額）。
 */
export function reportToCsv(report: MonthlyReport): string {
  const rows: string[] = ['field,key,value'];
  if (report.total !== undefined) rows.push(`total,,${report.total}`);
  if (report.byActivity) {
    for (const [key, value] of Object.entries(report.byActivity)) {
      rows.push(`byActivity,${key},${value}`);
    }
  }
  if (report.distinctPatients !== undefined) rows.push(`distinctPatients,,${report.distinctPatients}`);
  return rows.join('\n') + '\n';
}
