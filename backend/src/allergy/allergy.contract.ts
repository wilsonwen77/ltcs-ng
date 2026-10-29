/**
 * 過敏／不良反應（AllergyIntolerance）子系統契約（臨床安全，M 級）。
 *
 * 用途：登記住民藥物/食物/環境過敏，供給藥五對與伙食忌口把關之依據。
 * 以標準 FHIR AllergyIntolerance 承載：patient=住民、clinicalStatus=active、
 * category=medication|food|environment|biologic（硬擋）、criticality=low|high、
 * code.text=過敏原（自由文字，經去識別）。病人隔離＋租戶＋Idempotency 重放。
 */
export const ALLERGY_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAllergyIntolerance';

export const ALLERGY_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/allergy-idempotency';

export const CLINICAL_STATUS_SYSTEM =
  'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical';

/** 過敏分類白名單（AllergyIntolerance.category；硬擋白名單外）。 */
export const ALLERGY_CATEGORIES = ['medication', 'food', 'environment', 'biologic'] as const;
export type AllergyCategory = (typeof ALLERGY_CATEGORIES)[number];

/** 嚴重度白名單（AllergyIntolerance.criticality 子集）。 */
export const ALLERGY_CRITICALITIES = ['low', 'high'] as const;
export type AllergyCriticality = (typeof ALLERGY_CRITICALITIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR AllergyIntolerance）。 */
export interface SubmitAllergyBody {
  patientId?: unknown;
  /** 過敏原名稱（必填；經 write-pipeline 去識別）。 */
  substance?: unknown;
  /** 分類：須為 ALLERGY_CATEGORIES 之一（硬擋）。 */
  category?: unknown;
  /** 嚴重度（選填；預設 low）。 */
  criticality?: unknown;
  /** 反應表現自由文字（選填，如「全身紅疹、呼吸困難」）。 */
  reaction?: unknown;
}
