/**
 * 壓瘡／傷口紀錄（Observation）子系統契約（住民照護品質，M 級）。
 *
 * 用途：記錄住民壓瘡/傷口的部位與分期，供品質指標與評鑑。壓瘡發生率是長照評鑑核心指標。
 * 以 FHIR Observation 承載（category=exam、專屬 code 避免與生理量測/評估混淆）：
 *   patient=住民、code=壓瘡評估、bodySite=部位（白名單）、valueString=分期（白名單）。
 * 病人隔離＋租戶＋Idempotency 重放。
 */
export const WOUND_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsWoundAssessment';

export const WOUND_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/wound-idempotency';

/** 專屬觀察碼 CodeSystem＋固定 code（listActive 以此辨識壓瘡紀錄，與 vital-signs/評估不混）。 */
export const WOUND_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-assessment';
export const WOUND_CODE = 'pressure-injury';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/** 部位 CodeSystem（bodySite 綁定、硬擋白名單外）。 */
export const WOUND_SITE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-site';

/** 常見壓瘡好發部位白名單。 */
export const WOUND_SITES = [
  'sacrum', // 薦骨
  'heel', // 足跟
  'hip', // 髖部（大轉子）
  'ischium', // 坐骨
  'elbow', // 手肘
  'shoulder-blade', // 肩胛
  'occiput', // 後枕
  'ankle', // 踝
  'other', // 其他
] as const;
export type WoundSite = (typeof WOUND_SITES)[number];

/** 壓瘡分期白名單（NPUAP 分期）。 */
export const WOUND_STAGES = [
  'stage-1', // 第一期（指壓不變白紅斑）
  'stage-2', // 第二期（部分皮層缺損）
  'stage-3', // 第三期（全皮層缺損）
  'stage-4', // 第四期（全層組織缺損）
  'unstageable', // 無法分期
  'deep-tissue-injury', // 深部組織損傷
  'healed', // 已癒合
] as const;
export type WoundStage = (typeof WOUND_STAGES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitWoundBody {
  patientId?: unknown;
  /** 部位：須為 WOUND_SITES 之一（硬擋）。 */
  site?: unknown;
  /** 分期：須為 WOUND_STAGES 之一（硬擋）。 */
  stage?: unknown;
  /** 觀察時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填，如大小/滲液/處置；經去識別）。 */
  note?: unknown;
}
