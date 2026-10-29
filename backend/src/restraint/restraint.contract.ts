/**
 * 身體約束紀錄（Observation）子系統契約（住民權益／評鑑品質，M 級）。
 *
 * 用途：記錄住民身體約束的方式、原因與**家屬同意**。身體約束屬住民權益敏感項、評鑑必查，
 * 法規要求須有原因、同意、時限與監測。本輪先做「方式＋原因＋家屬同意」核心，
 * 醫囑連動/約束時限/定時監測放鬆屬後續（列殘留）。
 * 以 FHIR Observation 承載（專屬 code 辨識，不與壓瘡/跌倒/服務紀錄混）：
 *   patient=住民、valueString=約束方式、component=家屬同意(boolean)、note=原因。
 * 病人隔離＋租戶＋Idempotency 重放。
 */
export const RESTRAINT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsRestraint';

export const RESTRAINT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/restraint-idempotency';

export const RESTRAINT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint';
export const RESTRAINT_CODE = 'physical-restraint';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 約束同意 component 的 code（valueBoolean 承載家屬是否同意）。 */
export const RESTRAINT_CONSENT_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint-consent';
export const RESTRAINT_CONSENT_CODE = 'family-consent';

/** 約束方式白名單（硬擋白名單外）。 */
export const RESTRAINT_TYPES = [
  'bed-rail', // 床欄
  'limb', // 肢體約束帶
  'vest', // 背心約束
  'wheelchair-belt', // 輪椅安全帶
  'mitt', // 約束手套
  'other', // 其他
] as const;
export type RestraintType = (typeof RESTRAINT_TYPES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitRestraintBody {
  patientId?: unknown;
  /** 約束方式：須為 RESTRAINT_TYPES 之一（硬擋）。 */
  restraintType?: unknown;
  /** 約束原因（必填；法規要求，經去識別）。 */
  reason?: unknown;
  /** 家屬是否同意（必填 boolean；約束須經同意）。 */
  familyConsent?: unknown;
  /** 觀察時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填）。 */
  note?: unknown;
}
