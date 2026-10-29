/**
 * 沐浴清潔照護紀錄（Observation）子系統契約（住民日常照護，M 級）。
 *
 * 用途：記錄住民沐浴/清潔照護執行（盆浴/淋浴/床上擦澡/會陰沖洗/口腔清潔等），
 * 供清潔落實率、皮膚觀察與感染預防追蹤（長照日常照護核心之一）。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueString=清潔類型、
 * component=皮膚觀察。病人隔離＋租戶＋Idempotency 重放。
 */
export const HYGIENE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsHygieneRecord';

export const HYGIENE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/hygiene-idempotency';

export const HYGIENE_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene';
export const HYGIENE_CODE = 'hygiene-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 清潔照護類型白名單（valueString 綁定、硬擋白名單外）。 */
export const HYGIENE_TYPES = [
  'tub-bath', // 盆浴
  'shower', // 淋浴
  'bed-bath', // 床上擦澡
  'perineal-care', // 會陰沖洗
  'oral-care', // 口腔清潔
  'hair-wash', // 洗髮
  'partial-wash', // 局部清潔
] as const;
export type HygieneType = (typeof HYGIENE_TYPES)[number];

/** 皮膚觀察 CodeSystem（component 綁定、硬擋白名單外）。 */
export const SKIN_OBS_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene-skin-obs';

/** 沐浴當下皮膚觀察結果白名單（與翻身皮膚檢查對齊語意）。 */
export const SKIN_OBSERVATIONS = [
  'normal', // 正常
  'dry', // 乾燥（需保濕）
  'redness', // 發紅（壓瘡前兆，需追蹤）
  'rash', // 疹子/搔抓
  'wound', // 傷口（應轉傷口評估）
  'not-observed', // 未觀察
] as const;
export type SkinObservation = (typeof SKIN_OBSERVATIONS)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitHygieneBody {
  patientId?: unknown;
  /** 清潔類型：須為 HYGIENE_TYPES 之一（硬擋）。 */
  hygieneType?: unknown;
  /** 皮膚觀察：須為 SKIN_OBSERVATIONS 之一（選填；省略＝not-observed）。 */
  skinObservation?: unknown;
  /** 執行時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如特殊處置；經去識別）。 */
  note?: unknown;
}
