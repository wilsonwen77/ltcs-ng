/**
 * 機構人員（Practitioner）子系統契約（MODULE-MATRIX 行 35「人員/角色」，M 級）。
 *
 * 範圍：建立**機構內部員工**（照顧服務員、居家督導、護理/社工/治療師等）。
 * 照顧管理人員（照管師）在本系統預設為**外部參照**（掛在個案上），不以本模組建為內部員工——
 * 類別仍依 v2.4 六碼白名單硬擋；第 6 類只記錄產品碼，實際公告職類留待官方正本。
 */
export const PRACTITIONER_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsPractitioner';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆）。 */
export const PERSONNEL_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/personnel-idempotency';

/** 長照人員類別 CodeSystem（v2.4 六類；Practitioner.qualification.code 綁定、硬擋白名單外）。 */
export const LTC_PERSONNEL_CATEGORY_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';

export const LTC_PERSONNEL_EXTENSIONS = {
  employmentRelation: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-employment-relation',
  certificationValidFrom: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-certification-valid-from',
  certificationValidTo: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-certification-valid-to',
  continuingEducationPoints: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-continuing-education-points',
  registeredOrganization: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-registered-organization',
  renewalWindowStart: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-renewal-window-start',
  lifecycleEvent: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event',
  lifecycleEventDate: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event-date',
} as const;

/**
 * v2.4 六類（《長期照顧服務人員訓練認證繼續教育及登錄辦法》）。
 * 版本鎖定：法源 L0070045、民國 115/3/17 修正版六職類；此清單對齊該版，異動須同步更新本註解。
 * 第 6 類「其他經中央主管機關公告」為動態產品碼（pending-official-code），待官方正碼發布前不得冒充官方碼。
 */
export const LTC_PERSONNEL_CATEGORIES = [
  'care-service', // 照顧服務人員（照顧服務員、家庭托顧服務員）
  'home-service-supervisor', // 居家服務督導人員
  'professional-service', // 專業服務人員（護理、社工、治療師、教保員等）
  'care-management', // 照顧管理人員（照管師，本系統多為外部參照）
  'community-integrated-case-management', // 社區整合型服務中心個案管理人員（A單位）
  'announced-other', // 其他中央主管機關公告之人員（實際碼待公告，產品碼不可冒充官方碼）
] as const;
export type LtcPersonnelCategory = (typeof LTC_PERSONNEL_CATEGORIES)[number];

export const EMPLOYMENT_RELATIONS = ['internal', 'external-reference'] as const;
export type EmploymentRelation = (typeof EMPLOYMENT_RELATIONS)[number];

export const PERSONNEL_LIFECYCLE_EVENTS = ['departure', 'death'] as const;
export type PersonnelLifecycleEvent = (typeof PERSONNEL_LIFECYCLE_EVENTS)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Practitioner）。 */
export interface SubmitPersonnelBody {
  /** 員工姓名（經 write-pipeline 依員工去敏規則處理：對外亂碼）。 */
  name?: unknown;
  /** 長照人員類別：須為 LTC_PERSONNEL_CATEGORIES 之一（硬擋）。 */
  category?: unknown;
  /** 證照/登錄字號（選填）。 */
  licenseNo?: unknown;
  /** v2.4 認證證號（與舊 licenseNo 擇一，映射至 qualification.identifier）。 */
  certificationNo?: unknown;
  /** v2.4 機構內部或外部參照關係；省略時依類別預設。 */
  employmentRelation?: unknown;
  /** 認證效期，兩者需同時提供；最長六年。 */
  certifiedFrom?: unknown;
  certifiedTo?: unknown;
  /** 續教育積分目前累計值，非負整數。 */
  continuingEducationPoints?: unknown;
  /** 登錄單位（單一 Organization reference）。 */
  registeredOrganizationId?: unknown;
}

/** 離職／死亡 30 日內異動（伺服器以收到時間核對，不信任客戶端報到時間）。 */
export interface PersonnelLifecycleBody {
  event?: unknown;
  eventDate?: unknown;
}
