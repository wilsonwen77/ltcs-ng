/**
 * 喘息服務紀錄（Observation）子系統契約（住民照顧者支持／長照3.0，M 級；記錄骨架）。
 *
 * 用途：記錄住民接受「喘息服務」事件——服務型態（場域）＋服務時段＋長照3.0 戶外延伸旗標。
 * 以 FHIR Observation 承載（專屬 code 辨識，與生理量測/評估不混）：
 *   patient=住民、effectivePeriod=服務時段、component=服務型態（接 Lane-G RespiteServiceSetting）。
 * 病人隔離＋租戶＋型態白名單硬擋＋Idempotency 重放＋readback，比照 fall/glucose。
 *
 * 🔴 紅線（本模組一律不碰，留待 Wilson/官方正本）：
 *   不記 GA 給付碼、不算金額/年度額度/部分負擔、不做互斥/接續計價、不送政府申報。
 *   本模組只是「服務發生」的記錄骨架。
 */
export const RESPITE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsRespiteRecord';

/** Idempotency-Key 投影到的 identifier.system（重放只落一筆）。 */
export const RESPITE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/respite-idempotency';

/** 專屬觀察碼 CodeSystem＋固定 code（listActive 以此辨識喘息紀錄）。 */
export const RESPITE_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-respite';
export const RESPITE_CODE = 'respite-service-record';

export const OBSERVATION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';

/**
 * 喘息服務型態（場域分類）——接 Lane-G `RespiteServiceSetting` CodeSystem
 * （url https://fhir.ltcs-ng.tw/CodeSystem/RespiteServiceSetting，碼已到位）。
 * 僅取 5 個「場域」碼；Lane-G 的第 6 個概念 `outdoor-extension` 為旗標（見下），不列為場域桶。
 */
export const RESPITE_SERVICE_SETTING_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/RespiteServiceSetting';
export const RESPITE_SERVICE_SETTINGS = [
  'home', // 居家喘息
  'day-care', // 日間照顧喘息
  'residential', // 機構住宿喘息
  'small-scale-night', // 小規模多機能夜間喘息
  'community-station', // 巷弄喘息
] as const;
export type RespiteServiceSetting = (typeof RESPITE_SERVICE_SETTINGS)[number];

/**
 * 長照3.0 戶外延伸旗標（Lane-G code `outdoor-extension`；自 114/9/1 起居家喘息可延伸至安全戶外地點）。
 * 純場域旗標、無金額/額度；Lane-G 定義為「與 home 併用」→ 僅 setting==='home' 可標記。
 */
export const RESPITE_OUTDOOR_EXTENSION_FLAG = 'outdoor-extension';
export const RESPITE_OUTDOOR_EXTENSION_URL =
  'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-respite-outdoor-extension';

/** POST body（便利欄位；伺服器映射為 FHIR Observation）。 */
export interface SubmitRespiteBody {
  patientId?: unknown;
  /** 服務型態：須為 RESPITE_SERVICE_SETTINGS 之一（硬擋）。 */
  setting?: unknown;
  /** 服務時段起（ISO8601，必填）。 */
  start?: unknown;
  /** 服務時段迄（ISO8601，必填；須晚於 start）。 */
  end?: unknown;
  /** 長照3.0 戶外延伸旗標（選填 boolean；僅 setting==='home' 可為 true）。 */
  outdoorExtension?: unknown;
  /** 備註（選填，如替代主要照顧者情形；經去識別）。 */
  note?: unknown;
}
