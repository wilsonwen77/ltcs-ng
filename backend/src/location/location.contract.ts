/**
 * 室內定位事件入站（Flag）子系統契約（跨系統介接，L 介接｜Wilson 2026-10-30 授權＋承擔法規）。
 *
 * 用途：接收外部室內定位平台的安全/調度事件，以 FHIR Flag 承載為告警，供長照端處置：
 *  - 住民(Patient)：跌倒疑似/久臥疑似/SOS/電子圍籬越界(遊走離院) → 告警＋接壓瘡翻身/護理流程。
 *  - 人員(Practitioner)：**緊急意外時的勞動力調度支援**（可支援/已派遣/離站）——用途為資源調度，非監控
 *    （Wilson 2026-10-30 明示用意並承擔法規；台灣現行未規範定位調度）。
 *
 * FHIR 編碼：採本專案 canonical CodeSystem（`ltc-location-event`），供未來**跨院/跨機構整合**共用，
 * 結構對齊 HL7 RTLS IG（以 Flag 承載告警）。原始座標流不進本系統，只收「事件＋必要脈絡(樓層/區域)」。
 * 租戶隔離＋白名單硬擋＋Idempotency 重放＋readback；去敏/租戶由 write-pipeline 蓋。
 */
export const LOCATION_FLAG_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsLocationEventFlag';

export const LOCATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/location-event-idempotency';

/** 定位事件 CodeSystem（canonical；跨機構整合共用）。 */
export const LOCATION_EVENT_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-location-event';

/** 住民安全事件白名單（對應定位平台 safety domain；硬擋白名單外）。 */
export const RESIDENT_EVENTS = [
  'fall-suspected', // 跌倒疑似
  'immobility-suspected', // 久臥/久未移動疑似
  'sos', // 求救
  'geofence-exit', // 電子圍籬越界（遊走/離院）
] as const;
export type ResidentEvent = (typeof RESIDENT_EVENTS)[number];

/** 人員調度事件白名單（緊急支援調度用途）。 */
export const STAFF_EVENTS = [
  'dispatch-available', // 可支援（在站、可被調度）
  'dispatch-assigned', // 已派遣支援
  'off-site', // 離站（不可調度）
] as const;
export type StaffEvent = (typeof STAFF_EVENTS)[number];

export const ALL_EVENTS = [...RESIDENT_EVENTS, ...STAFF_EVENTS] as const;
export type LocationEvent = (typeof ALL_EVENTS)[number];

/** 對象型別：住民(Patient)或人員(Practitioner)。 */
export const SUBJECT_TYPES = ['patient', 'practitioner'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

/** 告警嚴重度（對齊既有 Flag severity 擴充）。 */
export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';

/** POST body（便利欄位；伺服器映射為 FHIR Flag）。 */
export interface SubmitLocationEventBody {
  /** 對象型別：patient（住民）｜practitioner（人員）。 */
  subjectType?: unknown;
  /** 對象 id（Patient 或 Practitioner 裸 id；須本租戶既有）。 */
  subjectId?: unknown;
  /** 事件：住民事件須配 patient、人員事件須配 practitioner（硬擋不匹配）。 */
  event?: unknown;
  /** 嚴重度（選填；預設依事件：SOS/跌倒=critical、其餘 warning/info）。 */
  severity?: unknown;
  /** 樓層（選填，脈絡）。 */
  floor?: unknown;
  /** 區域/zone（選填，脈絡）。 */
  zone?: unknown;
  /** 事件時間 ISO8601（選填；省略＝伺服器當下）。 */
  effectiveDateTime?: unknown;
  /** 備註（選填；經去識別）。🔴 不得帶原始座標流。 */
  note?: unknown;
}
