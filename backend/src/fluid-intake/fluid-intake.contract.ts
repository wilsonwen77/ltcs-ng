/**
 * 水分攝取紀錄（Observation）子系統契約（住民日常照護，M 級）。
 *
 * 用途：記錄住民每次飲水/流質攝取量，供脫水、水腫、心腎限水醫囑追蹤
 * （水分管理與排泄、營養照護相關；失智/臥床住民易攝取不足）。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueQuantity=毫升、
 * component=攝取途徑。病人隔離＋租戶＋Idempotency 重放。
 */
export const FLUID_INTAKE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsFluidIntakeRecord';

export const FLUID_INTAKE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/fluid-intake-idempotency';

export const FLUID_INTAKE_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-intake';
export const FLUID_INTAKE_CODE = 'fluid-intake-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 攝取量上限（單筆毫升）。單筆合理上限 2000ml，防誤填。 */
export const FLUID_VOLUME_MAX_ML = 2000;

/** UCUM 毫升單位（FHIR valueQuantity 標準）。 */
export const UCUM_SYSTEM = 'http://unitsofmeasure.org';
export const ML_UNIT_CODE = 'mL';

/** 攝取途徑 CodeSystem（component 綁定、硬擋白名單外）。 */
export const FLUID_ROUTE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-route';

/** 攝取途徑白名單。 */
export const FLUID_ROUTES = [
  'oral', // 經口飲用
  'tube', // 管灌（鼻胃管/胃造口）
  'iv', // 靜脈輸液
] as const;
export type FluidRoute = (typeof FLUID_ROUTES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitFluidIntakeBody {
  patientId?: unknown;
  /** 攝取量（毫升）：整數 1–FLUID_VOLUME_MAX_ML（硬擋）。 */
  volumeMl?: unknown;
  /** 攝取途徑：須為 FLUID_ROUTES 之一（硬擋）。 */
  route?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如飲品種類；經去識別）。 */
  note?: unknown;
}
