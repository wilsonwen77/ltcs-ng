/**
 * 給藥紀錄（eMAR，MedicationAdministration）子系統契約（MODULE-MATRIX 行 68，**L 級／用藥安全**）。
 *
 * 核心＝每筆給藥綁定其開藥醫囑（MedicationRequest），伺服器驗證**五對之「對人＋對藥」**：
 *  - 對人：給藥對象須＝醫囑的 subject 病人。
 *  - 對藥：實際給的健保藥碼須＝醫囑的藥（不得給與醫囑不同的藥）。
 * 其餘三對（劑量／時間／途徑）於本核心為「記錄」欄位（dose/route/時間），完整自動核對與
 * 掃碼、電子簽章、管制藥交班盤點列為增強（見 SPEC；臨床電子簽核尚未開發）。
 * 狀態 completed＝已給；not-done＝未給（必附未給藥原因）。同次給藥以 Idempotency-Key 防重放。
 */
export const MEDICATION_ADMINISTRATION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationAdministration';

export const MEDICATION_ADMINISTRATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/medication-administration-idempotency';

/** 給藥狀態（FHIR MedicationAdministration.status 子集）。 */
export const ADMINISTRATION_STATUSES = ['completed', 'not-done'] as const;
export type AdministrationStatus = (typeof ADMINISTRATION_STATUSES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR MedicationAdministration）。 */
export interface SubmitAdministrationBody {
  patientId?: unknown;
  /** 對應的開藥醫囑 MedicationRequest 裸 id（五對綁定來源）。 */
  medicationRequestId?: unknown;
  /** 實際給的健保藥碼（須與醫囑一致＝對藥）。 */
  nhiCode?: unknown;
  /** 狀態：completed（已給）或 not-done（未給）。 */
  status?: unknown;
  /** 未給藥原因（status=not-done 時必填）。 */
  notGivenReason?: unknown;
  /** 劑量自由文字（選填記錄；對劑量）。 */
  dose?: unknown;
  /** 途徑（選填記錄；對途徑，如 PO/口服）。 */
  route?: unknown;
  /** 給藥時間 ISO8601（選填；省略＝伺服器當下＝對時間）。 */
  performedDateTime?: unknown;
  /** 給藥者 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註（選填；經 write-pipeline 去識別）。 */
  note?: unknown;
}
