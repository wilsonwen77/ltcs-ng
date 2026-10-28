/**
 * 開藥／醫囑（MedicationRequest）子系統契約（MODULE-MATRIX 行 67，M 級）。
 *
 * 與「在用藥／用藥史（MedicationStatement）」的關鍵領域差異（刻意不照抄）：
 *  - MedicationRequest 是「處方／醫囑」，**同一病人同一藥可合法重開（續方）**，
 *    故**不**以 (tenant+病人+碼) 內容去重（那會誤擋續方）；改用呼叫端 Idempotency-Key
 *    做 exactly-once 重放保護（同 intake/careplan）。
 *  - 必帶 FHIR `intent='order'`、伺服器衍生 `authoredOn`；`requester`（開立者 Practitioner）選填。
 *  - 健保藥碼一律由本地主檔複驗（write-pipeline 全樹掃描亦為後盾），不信客戶端標記。
 */
export const MEDICATION_REQUEST_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationRequest';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆；與去重內容無關）。 */
export const MEDICATION_REQUEST_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/medication-request-idempotency';

/** POST body（便利欄位；伺服器映射為 FHIR MedicationRequest）。 */
export interface SubmitMedicationRequestBody {
  patientId?: unknown;
  nhiCode?: unknown;
  /** 開立者 Practitioner 的裸 id（選填）。 */
  requesterId?: unknown;
  /** 用法用量自由文字（選填；經 write-pipeline 去識別）。 */
  dosageText?: unknown;
}
