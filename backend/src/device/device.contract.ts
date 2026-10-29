/**
 * 輔具使用紀錄（DeviceUseStatement）子系統契約（住民照護，M 級）。
 *
 * 用途：記錄住民使用中的輔具（輪椅、助行器、助聽器、假牙、眼鏡…），供照護/交班/盤點。
 * 以 FHIR DeviceUseStatement 承載：subject=住民、status=active、
 * device.concept=輔具類別（硬擋白名單外）、note=型號/備註。病人隔離＋租戶＋Idempotency 重放。
 */
export const DEVICE_USE_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsDeviceUse';

export const DEVICE_USE_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/device-use-idempotency';

/** 輔具類別 CodeSystem（硬擋白名單外）。 */
export const DEVICE_TYPE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-assistive-device';

/** 常見長照輔具白名單。 */
export const DEVICE_TYPES = [
  'wheelchair', // 輪椅
  'walker', // 助行器
  'cane', // 拐杖
  'hearing-aid', // 助聽器
  'dentures', // 假牙
  'glasses', // 眼鏡
  'hospital-bed', // 照護床
  'oxygen', // 氧氣機
  'nasogastric-tube', // 鼻胃管
  'urinary-catheter', // 導尿管
  'other', // 其他
] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR DeviceUseStatement）。 */
export interface SubmitDeviceBody {
  patientId?: unknown;
  /** 輔具類別：須為 DEVICE_TYPES 之一（硬擋）。 */
  deviceType?: unknown;
  /** 開始使用時間 ISO8601（選填；省略＝伺服器當下）。 */
  recordedOn?: unknown;
  /** 備註（選填，如型號/尺寸/廠牌；經去識別）。 */
  note?: unknown;
}
