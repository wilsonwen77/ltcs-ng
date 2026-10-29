/**
 * 翻身擺位紀錄（Observation）子系統契約（住民照護品質／壓瘡預防，M 級）。
 *
 * 用途：記錄臥床住民每次翻身後的擺位姿勢與壓點皮膚檢查，支撐壓瘡預防常規
 * （定時翻身 q2h 是長照照護與評鑑核心）。與壓瘡（wound）模組同屬皮膚完整性照護群組。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueString=擺位姿勢、
 * component=壓點皮膚檢查結果。病人隔離＋租戶＋Idempotency 重放。
 */
export const REPOSITION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsRepositionRecord';

export const REPOSITION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/reposition-idempotency';

export const REPOSITION_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition';
export const REPOSITION_CODE = 'reposition-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 擺位姿勢白名單（valueString 綁定、硬擋白名單外）。 */
export const POSITIONS = [
  'supine', // 仰臥
  'left-lateral', // 左側臥
  'right-lateral', // 右側臥
  'prone', // 俯臥
  'fowler', // 半坐臥（床頭抬高）
  'sitting', // 端坐（下床坐椅）
] as const;
export type Position = (typeof POSITIONS)[number];

/** 壓點皮膚檢查 CodeSystem（component 綁定、硬擋白名單外）。 */
export const SKIN_CHECK_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition-skin-check';

/** 翻身當下壓點皮膚檢查結果白名單。 */
export const SKIN_CHECKS = [
  'intact', // 完整無異常
  'redness', // 發紅（壓瘡前兆，需追蹤）
  'broken', // 破損（疑似壓瘡，應轉傷口評估）
  'not-checked', // 未檢查
] as const;
export type SkinCheck = (typeof SKIN_CHECKS)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitRepositionBody {
  patientId?: unknown;
  /** 擺位姿勢：須為 POSITIONS 之一（硬擋）。 */
  position?: unknown;
  /** 壓點皮膚檢查：須為 SKIN_CHECKS 之一（選填；省略＝not-checked）。 */
  skinCheck?: unknown;
  /** 執行時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如特殊處置；經去識別）。 */
  note?: unknown;
}
