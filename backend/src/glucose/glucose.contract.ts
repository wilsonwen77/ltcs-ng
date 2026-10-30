/**
 * 血糖監測紀錄（Observation）子系統契約（住民慢病照護，M 級）。
 *
 * 用途：記錄糖尿病住民血糖值與量測時機，供低血糖（<70）、高血糖（>180）追蹤與
 * 胰島素/口服藥照護（糖尿病是長照常見慢病）。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueQuantity=mg/dL、
 * component=量測時機。病人隔離＋租戶＋Idempotency 重放。
 */
export const GLUCOSE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsGlucoseRecord';

export const GLUCOSE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/glucose-idempotency';

export const GLUCOSE_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose';
export const GLUCOSE_CODE = 'glucose-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 血糖值生理合理範圍（mg/dL，整數硬擋，防誤填）。 */
export const GLUCOSE_MIN_MGDL = 20;
export const GLUCOSE_MAX_MGDL = 600;

/** 低血糖/高血糖門檻（供前端標示，非後端擋；臨床通用值）。 */
export const GLUCOSE_HYPO_MGDL = 70;
export const GLUCOSE_HYPER_MGDL = 180;

/** UCUM mg/dL 單位（FHIR valueQuantity 標準）。 */
export const UCUM_SYSTEM = 'http://unitsofmeasure.org';
export const MGDL_UNIT_CODE = 'mg/dL';

/** 量測時機 CodeSystem（component 綁定、硬擋白名單外）。 */
export const GLUCOSE_TIMING_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose-timing';

/** 量測時機白名單。 */
export const GLUCOSE_TIMINGS = [
  'fasting', // 空腹
  'pre-meal', // 飯前
  'post-meal', // 飯後
  'bedtime', // 睡前
  'random', // 隨機
] as const;
export type GlucoseTiming = (typeof GLUCOSE_TIMINGS)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitGlucoseBody {
  patientId?: unknown;
  /** 血糖值（mg/dL）：整數 GLUCOSE_MIN–GLUCOSE_MAX（硬擋）。 */
  valueMgdl?: unknown;
  /** 量測時機：須為 GLUCOSE_TIMINGS 之一（硬擋）。 */
  timing?: unknown;
  /** 量測時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如處置；經去識別）。 */
  note?: unknown;
}
