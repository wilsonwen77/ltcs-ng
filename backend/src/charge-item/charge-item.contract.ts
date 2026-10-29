/**
 * 可申報服務項目／請款草稿（ChargeItem）子系統契約（**L 級｜金流**）。
 *
 * ⚠️ 紅線界定（本輪刻意限縮，避免捏造官方資料與對外送出）：
 * - 長照**給付碼為官方資料，不內建假碼表**；benefitCode 僅驗格式（英數 1–16），實際碼由呼叫端/官方碼表提供。
 * - **不計算金額/費率/部分負擔**（官方費率與身分別負擔比率須 Wilson 提供規則，另輪）。
 * - **不彙總為 Claim、不對外申報上傳**（對外介接＝紅線，停等 Wilson＋QF_LIVE_OK）。
 * 本模組只安全地「記一筆可申報項目」：服務內容、給付碼、數量、時間，status=billable（草稿性質）。
 * 以 FHIR ChargeItem 承載：subject=住民、code=給付碼、quantity=次數。病人隔離＋租戶＋Idempotency 重放。
 */
export const CHARGE_ITEM_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsChargeItem';

export const CHARGE_ITEM_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/charge-item-idempotency';

/** 長照給付碼 CodeSystem（system URL 為本專案；**code 值不內建、不捏造**，由呼叫端提供）。 */
export const LTC_BENEFIT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-benefit-code';

/** ChargeItem.status 白名單（本模組僅允許草稿性質狀態；不含已請款/已核銷等對外狀態）。 */
export const CHARGE_ITEM_STATUSES = ['planned', 'billable'] as const;
export type ChargeItemStatus = (typeof CHARGE_ITEM_STATUSES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR ChargeItem）。 */
export interface SubmitChargeItemBody {
  patientId?: unknown;
  /** 長照給付碼（必填；僅驗格式 英數 1–16，不比對內建碼表——官方碼不捏造）。 */
  benefitCode?: unknown;
  /** 服務內容描述（必填；給付碼對應的白話說明，經去識別）。 */
  description?: unknown;
  /** 次數／數量（必填；正整數 1–999）。 */
  quantity?: unknown;
  /** 狀態（選填；planned|billable，預設 billable）。 */
  status?: unknown;
  /** 服務時間 ISO8601（選填；省略＝伺服器當下）。 */
  occurrenceDateTime?: unknown;
  /** 備註（選填）。 */
  note?: unknown;
}
