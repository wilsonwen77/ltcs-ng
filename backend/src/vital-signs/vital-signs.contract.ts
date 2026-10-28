/**
 * 生理量測紀錄（Observation，vital-signs）子系統契約（MODULE-MATRIX Batch 6，M 級）。
 *
 * 用途：護理/照服員對住民每日生理量測留痕（血壓、脈搏、體溫、血氧、呼吸、體重、血糖）。
 * 以標準 FHIR Observation 承載：category=vital-signs、code=LOINC、valueQuantity 帶 UCUM 單位。
 * 每型附合理值域（資料完整性，fail-closed）：越界即 400，杜絕打錯（如體溫 420）落地。
 * 同型同日可多次量測，故以 Idempotency-Key 做重放保護，非內容去重。
 *
 * 血壓以收縮壓/舒張壓兩筆獨立 vital Observation 記錄（各為合法 vital-sign），不綁 BP panel，保持簡單可用。
 */
export const VITAL_SIGN_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsVitalSign';

export const VITAL_SIGN_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/vital-sign-idempotency';

export const LOINC_SYSTEM = 'http://loinc.org';
export const UCUM_SYSTEM = 'http://unitsofmeasure.org';
export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';
export const VITAL_SIGNS_CATEGORY = 'vital-signs';

/** 生理量測型別定義：LOINC 碼、UCUM 單位、合理值域（含界，越界 400）。 */
export interface VitalTypeDef {
  loinc: string;
  unit: string;
  min: number;
  max: number;
}

/** 常見長照生理量測白名單（未知型別硬擋）。 */
export const VITAL_TYPES = {
  systolic: { loinc: '8480-6', unit: 'mm[Hg]', min: 40, max: 300 }, // 收縮壓
  diastolic: { loinc: '8462-4', unit: 'mm[Hg]', min: 20, max: 200 }, // 舒張壓
  pulse: { loinc: '8867-4', unit: '/min', min: 20, max: 250 }, // 脈搏
  temperature: { loinc: '8310-5', unit: 'Cel', min: 30, max: 45 }, // 體溫
  'respiratory-rate': { loinc: '9279-1', unit: '/min', min: 4, max: 80 }, // 呼吸
  spo2: { loinc: '59408-5', unit: '%', min: 50, max: 100 }, // 血氧飽和
  'body-weight': { loinc: '29463-7', unit: 'kg', min: 1, max: 400 }, // 體重
  'blood-glucose': { loinc: '2339-0', unit: 'mg/dL', min: 10, max: 1000 }, // 血糖
} as const satisfies Record<string, VitalTypeDef>;

export type VitalType = keyof typeof VITAL_TYPES;
export const VITAL_TYPE_KEYS = Object.keys(VITAL_TYPES) as VitalType[];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitVitalSignBody {
  patientId?: unknown;
  /** 量測型別：須為 VITAL_TYPES 之一（硬擋）。 */
  type?: unknown;
  /** 量測值（數字；須在該型別合理值域內，越界 400）。 */
  value?: unknown;
  /** 量測時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 量測人員 Practitioner 裸 id（選填）。 */
  performerId?: unknown;
  /** 備註自由文字（選填；經 write-pipeline 去識別）。 */
  note?: unknown;
}
