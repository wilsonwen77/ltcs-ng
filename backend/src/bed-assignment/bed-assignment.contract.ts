/**
 * 床位指派紀錄（Observation）子系統契約（住民入住/床位管理，M 級）。
 *
 * 用途：記錄住民床位指派/異動事件——住民於何時指派到哪個床位、或撤床/換床。
 * 住宿機構床位管理與評鑑、交班、感染管制分區皆需。住民「目前床位」＝該住民最新一筆指派。
 * 以 FHIR Observation 承載（專屬 code 辨識，不與其他照護紀錄混）：
 *   patient=住民、valueString=床位標示(bedLabel)、component=指派狀態(assigned/vacated/transferred)
 *   ＋選填 floor/room 脈絡。病人隔離＋租戶＋Idempotency 重放。
 *
 * 備註：藍圖原規劃以 Basic profile（BedAssignment）承載；本輪為與既有事件-紀錄模式一致、
 * 沿用成熟的 Observation 寫入管線（readback/冪等/逐物件授權），先以專屬碼 Observation 落地；
 * 改綁 Basic+Location 空間實體列為後續精修（列殘留）。
 */
export const BED_ASSIGNMENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsBedAssignment';

export const BED_ASSIGNMENT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/bed-assignment-idempotency';

/**
 * 請求指紋 identifier system：綁定「客戶端原始請求內容」的雜湊，供同 Idempotency-Key
 * 重放時比對——內容相同回既有(200)、不同回 409。
 * 🔴 指紋只納客戶端有明確提供的欄位；未提供而由伺服器預設者（如 effectiveDateTime 預設當下）
 *   不納入，否則未指定時間的正常重放會因 now() 不同被誤判衝突。
 */
export const BED_ASSIGNMENT_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/bed-assignment-request-fingerprint';

export const BED_ASSIGNMENT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-bed-assignment';
export const BED_ASSIGNMENT_CODE = 'bed-assignment-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 指派狀態 component 的 CodeSystem（硬擋白名單外）。 */
export const BED_STATUS_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-bed-assignment-status';

/** 指派狀態白名單。 */
export const BED_STATUSES = [
  'assigned', // 指派入住（指派到此床）
  'transferred', // 換床（移至他床）
  'vacated', // 撤床/退住（釋出床位）
] as const;
export type BedStatus = (typeof BED_STATUSES)[number];

/** 床位標示最大長度（去識別後自由字串，如 "3F-305-A"）。 */
export const BED_LABEL_MAX = 64;
/** 樓層/房間脈絡最大長度。 */
export const BED_CONTEXT_MAX = 64;

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitBedAssignmentBody {
  patientId?: unknown;
  /** 床位標示（必填；如 "3F-305-A"；經去識別）。 */
  bedLabel?: unknown;
  /** 指派狀態：須為 BED_STATUSES 之一（硬擋）。 */
  status?: unknown;
  /** 樓層（選填，脈絡）。 */
  floor?: unknown;
  /** 房間（選填，脈絡）。 */
  room?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填；經去識別）。 */
  note?: unknown;
}
