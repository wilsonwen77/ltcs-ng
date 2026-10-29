/**
 * 排泄照護紀錄（Observation）子系統契約（住民日常照護，M 級）。
 *
 * 用途：記錄臥床/失能住民的排便與排尿照護事件，供便祕、腹瀉、失禁與尿量異常追蹤
 * （排泄照護是長照日常核心，與水分/營養、皮膚完整性照護相關）。
 * 以 FHIR Observation 承載（專屬 code 辨識）：patient=住民、valueString=型態、
 * component=性狀/失禁註記。病人隔離＋租戶＋Idempotency 重放。
 */
export const ELIMINATION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsEliminationRecord';

export const ELIMINATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/elimination-idempotency';

export const ELIMINATION_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination';
export const ELIMINATION_CODE = 'elimination-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 排泄種類白名單（valueString 綁定、硬擋白名單外）。 */
export const ELIMINATION_KINDS = [
  'bowel', // 排便
  'urine', // 排尿
] as const;
export type EliminationKind = (typeof ELIMINATION_KINDS)[number];

/** 性狀 CodeSystem（component 綁定、硬擋白名單外）。 */
export const ELIMINATION_TRAIT_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-trait';

/**
 * 性狀白名單。排便參考 Bristol 糞便量表精神（硬/正常/軟/水樣），
 * 排尿以常見照護觀察（正常/量少/量多/血尿/混濁）；通用 none 表未評。
 */
export const ELIMINATION_TRAITS = [
  // 排便性狀
  'stool-hard', // 硬便（便祕傾向）
  'stool-normal', // 成形正常
  'stool-loose', // 軟便
  'stool-watery', // 水樣便（腹瀉傾向）
  // 排尿性狀
  'urine-normal', // 正常
  'urine-scant', // 量少
  'urine-excess', // 量多
  'urine-blood', // 血尿
  'urine-turbid', // 混濁
  // 通用
  'none', // 未評/不適用
] as const;
export type EliminationTrait = (typeof ELIMINATION_TRAITS)[number];

/** 是否失禁（component 綁定；選填，預設 continent＝未失禁）。 */
export const CONTINENCE_STATES = ['continent', 'incontinent'] as const;
export type ContinenceState = (typeof CONTINENCE_STATES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitEliminationBody {
  patientId?: unknown;
  /** 種類：須為 ELIMINATION_KINDS 之一（硬擋）。 */
  kind?: unknown;
  /** 性狀：須為 ELIMINATION_TRAITS 之一（硬擋）。 */
  trait?: unknown;
  /** 失禁註記：須為 CONTINENCE_STATES 之一（選填；省略＝continent）。 */
  continence?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如處置；經去識別）。 */
  note?: unknown;
}
