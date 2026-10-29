/**
 * 交班紀錄（Communication）子系統契約（MODULE-MATRIX 行 58，S/M 級）。
 *
 * 用途：護理/照服員換班時對某住民留痕——本班重點、待辦、特別狀況，交給下一班。
 * 以標準 FHIR Communication 承載：subject=個案、category=班別、payload=交班內容、
 * priority=routine|urgent（特別狀況可標緊急）。病人隔離＋租戶＋Idempotency 重放。
 *
 * 待辦（Task）屬後續增強，本模組先聚焦交班內容本體（Communication）。
 */
export const HANDOVER_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsHandover';

export const HANDOVER_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/handover-idempotency';

/** 班別 CodeSystem（Communication.category 綁定、硬擋白名單外）。 */
export const SHIFT_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-shift';

/** 常見三班別（白名單；未知班別硬擋）。 */
export const SHIFTS = ['day', 'evening', 'night'] as const;
export type Shift = (typeof SHIFTS)[number];

/** 交班優先度（對齊 FHIR Communication.priority 子集）。 */
export const HANDOVER_PRIORITIES = ['routine', 'urgent'] as const;
export type HandoverPriority = (typeof HANDOVER_PRIORITIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Communication）。 */
export interface SubmitHandoverBody {
  patientId?: unknown;
  /** 班別：須為 SHIFTS 之一（硬擋）。 */
  shift?: unknown;
  /** 交班內容自由文字（必填；經 write-pipeline 去識別）。 */
  note?: unknown;
  /** 優先度（選填；預設 routine）。urgent＝特別狀況需提醒下一班。 */
  priority?: unknown;
  /** 交班人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 交班時間 ISO8601（選填；省略＝伺服器當下）。 */
  sentDateTime?: unknown;
}
