/**
 * 跌倒紀錄（Observation）子系統契約（住民安全品質，M 級）。
 *
 * 用途：記錄住民跌倒事件地點與傷害程度，供安全品質指標與追蹤。跌倒率是長照評鑑核心指標。
 * 本模組為「日常事件紀錄」，非法定意外通報（通報屬 L 級，另立）。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueString=傷害程度、
 * component=地點。病人隔離＋租戶＋Idempotency 重放。
 */
export const FALL_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsFallEvent';

export const FALL_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/fall-idempotency';

export const FALL_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-event';
export const FALL_CODE = 'fall-incident';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 跌倒地點 CodeSystem（component 綁定、硬擋白名單外）。 */
export const FALL_LOCATION_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-location';

/** 常見跌倒地點白名單。 */
export const FALL_LOCATIONS = [
  'bedside', // 床邊
  'bathroom', // 浴廁
  'corridor', // 走廊
  'dining', // 餐廳
  'activity-room', // 活動室
  'outdoor', // 戶外
  'other', // 其他
] as const;
export type FallLocation = (typeof FALL_LOCATIONS)[number];

/** 傷害程度白名單。 */
export const INJURY_LEVELS = ['none', 'minor', 'major'] as const;
export type InjuryLevel = (typeof INJURY_LEVELS)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitFallBody {
  patientId?: unknown;
  /** 地點：須為 FALL_LOCATIONS 之一（硬擋）。 */
  location?: unknown;
  /** 傷害程度：須為 INJURY_LEVELS 之一（硬擋）。 */
  injuryLevel?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如經過/處置；經去識別）。 */
  note?: unknown;
}
