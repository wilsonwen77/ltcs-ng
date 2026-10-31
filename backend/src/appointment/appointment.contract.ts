/**
 * 排班／服務預約（FHIR Appointment）子系統契約（排班派工，M 級）。
 *
 * 用途：登記住民服務預約／照服員排班——住民×照服員×時段×狀態，並做時段衝突檢查
 * （同一照服員或同一住民時間重疊的生效預約不得重複排）。以標準 FHIR Appointment 承載：
 * participant=Patient(住民)＋Practitioner(照服員)、start/end(ISO8601)、status 白名單。
 * 病人隔離＋租戶＋Idempotency 重放＋readback（請求指紋＋整資源完整性，比照 bed-assignment）。
 */
export const APPOINTMENT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAppointment';

export const APPOINTMENT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/appointment-idempotency';

/** 請求指紋 identifier system：綁定客戶端原始請求（prepare 去識別前）的雜湊，供同 key 重放比對。 */
export const APPOINTMENT_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/appointment-request-fingerprint';

/** 服務類型 CodeSystem（供標示預約服務項；component/serviceType 綁定）。 */
export const APPOINTMENT_SERVICE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-appointment-service';

/** 預約狀態白名單（FHIR Appointment.status 子集）。 */
export const APPOINTMENT_STATUSES = [
  'proposed', // 提議（未確認）
  'booked', // 已預約
  'arrived', // 已到（服務進行中）
  'fulfilled', // 已完成
  'cancelled', // 已取消
  'noshow', // 未到
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** 佔用時段的生效狀態（衝突檢查對象）：這些狀態視為實際佔用照服員/住民時段。 */
export const APPOINTMENT_ACTIVE_STATUSES: readonly AppointmentStatus[] = ['proposed', 'booked', 'arrived'];

/**
 * 時段切格精度（分鐘）：原子鎖票法以固定 15 分格為單位對「照服員×格」「住民×格」各取一張鎖。
 * 同格視為衝突（近似）；長照服務 ≥30 分，15 分精度足夠（殘留：近似、非逐秒）。
 */
export const APPOINTMENT_SLOT_MINUTES = 15;

/** 時段鎖（FHIR Basic）的 code.coding system：辨識此 Basic 為「預約時段鎖」資源。 */
export const APPOINTMENT_SLOT_LOCK_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-appointment-slot-lock';

/**
 * 時段鎖的決定性唯一鍵 identifier system：value = `${actorRef}:${slotIndex}`
 * （如 'Practitioner/prac-1:1234567'），搭配 conditionalCreate(ifNoneExist) 達成「同 actor×格」原子互斥。
 */
export const APPOINTMENT_SLOT_LOCK_IDENTIFIER_SYSTEM =
  'https://ltcs-ng.tw/fhir/appointment-slot-lock';

/** 時段鎖的擁有者 identifier system：value = 本預約的 Idempotency-Key，供「自己重放」辨識（擁有者相同＝非衝突）。 */
export const APPOINTMENT_SLOT_LOCK_OWNER_SYSTEM =
  'https://ltcs-ng.tw/fhir/appointment-slot-lock-owner';

/** 服務類型白名單（選填；機構常見服務）。 */
export const APPOINTMENT_SERVICES = [
  'bathing', // 沐浴
  'meal-assist', // 協助用餐
  'medication', // 用藥提醒/給藥
  'rehab', // 復健
  'escort', // 陪同就醫
  'housekeeping', // 家務
  'other', // 其他
] as const;
export type AppointmentService = (typeof APPOINTMENT_SERVICES)[number];

/** POST body（便利欄位；伺服器映射為 FHIR Appointment）。 */
export interface SubmitAppointmentBody {
  /** 住民 id（必填）。 */
  patientId?: unknown;
  /** 照服員 Practitioner id（必填）。 */
  practitionerId?: unknown;
  /** 開始時間 ISO8601（必填）。 */
  start?: unknown;
  /** 結束時間 ISO8601（必填；須晚於 start）。 */
  end?: unknown;
  /** 狀態：須為 APPOINTMENT_STATUSES 之一（硬擋）。 */
  status?: unknown;
  /** 服務類型（選填；APPOINTMENT_SERVICES 之一）。 */
  service?: unknown;
  /** 備註（選填；經去識別）。 */
  note?: unknown;
}
