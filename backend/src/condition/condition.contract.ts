/**
 * 問題清單／診斷（Condition）子系統契約（臨床背景，M 級）。
 *
 * 用途：登記住民的慢性病/健康問題（問題清單）或就醫診斷，讓照護有完整背景。
 * 以標準 FHIR Condition 承載：subject=住民、clinicalStatus=active、
 * category=problem-list-item|encounter-diagnosis（硬擋）、severity=mild|moderate|severe（選填）、
 * code.text=問題/診斷名稱（自由文字，經去識別）。病人隔離＋租戶＋Idempotency 重放。
 */
export const CONDITION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsCondition';

export const CONDITION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/condition-idempotency';

export const CLINICAL_STATUS_SYSTEM =
  'http://terminology.hl7.org/CodeSystem/condition-clinical';
export const CONDITION_CATEGORY_SYSTEM =
  'http://terminology.hl7.org/CodeSystem/condition-category';

/** 問題分類白名單（Condition.category；硬擋白名單外）。 */
export const CONDITION_CATEGORIES = ['problem-list-item', 'encounter-diagnosis'] as const;
export type ConditionCategory = (typeof CONDITION_CATEGORIES)[number];

/** 嚴重度白名單（Condition.severity 常用三級；選填）。 */
export const CONDITION_SEVERITIES = ['mild', 'moderate', 'severe'] as const;
export type ConditionSeverity = (typeof CONDITION_SEVERITIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Condition）。 */
export interface SubmitConditionBody {
  patientId?: unknown;
  /** 問題/診斷名稱（必填；經 write-pipeline 去識別）。 */
  problem?: unknown;
  /** 分類：須為 CONDITION_CATEGORIES 之一（硬擋）。 */
  category?: unknown;
  /** 嚴重度（選填：mild|moderate|severe）。 */
  severity?: unknown;
  /** 發病/診斷時間 ISO8601（選填）。 */
  onsetDateTime?: unknown;
  /** 備註（選填）。 */
  note?: unknown;
}
