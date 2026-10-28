/**
 * 機構人員（Practitioner）子系統契約（MODULE-MATRIX 行 35「人員/角色」，M 級）。
 *
 * 範圍：建立**機構內部員工**（照顧服務員、居家督導、護理/社工/治療師等）。
 * 照顧管理人員（照管師）在本系統為**外部參照**（掛在個案上），不以本模組建為內部員工——
 * 但類別白名單仍收錄之，以「類別硬擋」精神拒絕白名單外的未知類別（依研究
 * docs/research/LTC-PERSONNEL-CATEGORIES-RESEARCH-20261028.md）。
 */
export const PRACTITIONER_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsPractitioner';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆）。 */
export const PERSONNEL_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/personnel-idempotency';

/** 長照人員類別 CodeSystem（官方 4 類；Practitioner.qualification.code 綁定、硬擋白名單外）。 */
export const LTC_PERSONNEL_CATEGORY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';

/** 官方 4 類（《長期照顧服務人員訓練認證繼續教育及登錄辦法》）。 */
export const LTC_PERSONNEL_CATEGORIES = [
  'care-service', // 照顧服務人員（照顧服務員、家庭托顧服務員）
  'home-service-supervisor', // 居家服務督導人員
  'professional-service', // 專業服務人員（護理、社工、治療師、教保員等）
  'care-management', // 照顧管理人員（照管師，本系統多為外部參照）
] as const;
export type LtcPersonnelCategory = (typeof LTC_PERSONNEL_CATEGORIES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Practitioner）。 */
export interface SubmitPersonnelBody {
  /** 員工姓名（經 write-pipeline 依員工去敏規則處理：對外亂碼）。 */
  name?: unknown;
  /** 長照人員類別：須為 LTC_PERSONNEL_CATEGORIES 之一（硬擋）。 */
  category?: unknown;
  /** 證照/登錄字號（選填）。 */
  licenseNo?: unknown;
}
