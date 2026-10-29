/**
 * 疼痛評估（Observation）子系統契約（照護品質「第五生命徵象」，M 級）。
 *
 * 用途：記錄住民疼痛分數（0–10 NRS）、部位，供疼痛管理與品質指標。
 * 以 FHIR Observation 承載（專屬 code 辨識，不與生理量測/壓瘡/跌倒混）：
 *   patient=住民、valueInteger=0–10 分、component=部位。病人隔離＋租戶＋Idempotency 重放。
 */
export const PAIN_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsPainAssessment';

export const PAIN_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/pain-idempotency';

export const PAIN_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-assessment';
export const PAIN_CODE = 'pain-score-nrs';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 疼痛部位 CodeSystem（component 綁定、硬擋白名單外）。 */
export const PAIN_SITE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-site';

/** 常見疼痛部位白名單。 */
export const PAIN_SITES = [
  'head', // 頭部
  'chest', // 胸部
  'abdomen', // 腹部
  'back', // 背/腰
  'limbs', // 四肢
  'joints', // 關節
  'wound', // 傷口處
  'other', // 其他
  'unspecified', // 未指定
] as const;
export type PainSite = (typeof PAIN_SITES)[number];

/** 疼痛分數範圍（NRS 0–10）。 */
export const PAIN_SCORE_MIN = 0;
export const PAIN_SCORE_MAX = 10;

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitPainBody {
  patientId?: unknown;
  /** 疼痛分數 0–10（必填整數；越界硬擋）。 */
  score?: unknown;
  /** 部位：須為 PAIN_SITES 之一（硬擋）。 */
  site?: unknown;
  /** 評估時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如性質/處置；經去識別）。 */
  note?: unknown;
}
