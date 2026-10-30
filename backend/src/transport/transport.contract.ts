/**
 * 住民交通車接送排程（FHIR Basic）子系統契約（就醫陪同／復康巴士，M 級）。
 *
 * 用途：登記長照住民的接送排程——住民×方向(接/送)×時間×起訖地點×車輛×（選填）司機×狀態。
 * FHIR R4 無專屬「接送」資源，採 Basic 承載（code 辨識，便利欄位走 canonical extension），
 * 比照 menu（機構層 Basic）樣式；但本資源為「病人層」：
 *   Basic.subject = Reference(Patient/xxx) → patient-scope 經 subject 綁本病人（比照 bed 的病人隔離）。
 * 病人隔離＋租戶隔離（write-pipeline 蓋租戶標籤）＋Idempotency 重放＋readback
 * （請求指紋＋整資源完整性，比照 appointment/bed-assignment）。
 */
export const TRANSPORT_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsTransportTrip';

export const TRANSPORT_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/transport-idempotency';

/** 請求指紋 identifier system：綁定客戶端原始請求（prepare 去識別前）的雜湊，供同 key 重放比對。 */
export const TRANSPORT_REQUEST_FP_SYSTEM =
  'https://ltcs-ng.tw/fhir/transport-request-fingerprint';

export const TRANSPORT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-transport';
export const TRANSPORT_CODE = 'transport-trip';

/** Basic 無原生值欄位 → 接送便利欄位以 extension 承載（本專案 canonical extension URL）。 */
export const TRANSPORT_EXT = {
  direction: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-direction',
  scheduledTime: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-scheduled-time',
  fromText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-from',
  toText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-to',
  vehicle: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-vehicle',
  driverId: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-driver',
  status: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-status',
  note: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-note',
} as const;

/** 方向白名單（硬擋白名單外）：pickup＝接（去程至目的地）、dropoff＝送（回程返機構）。 */
export const TRANSPORT_DIRECTIONS = ['pickup', 'dropoff'] as const;
export type TransportDirection = (typeof TRANSPORT_DIRECTIONS)[number];

/** 接送狀態白名單（硬擋白名單外）。 */
export const TRANSPORT_STATUSES = [
  'proposed', // 提議（未確認）
  'booked', // 已排定
  'enroute', // 車輛行進中
  'completed', // 已完成
  'cancelled', // 已取消
  'noshow', // 住民未到
] as const;
export type TransportStatus = (typeof TRANSPORT_STATUSES)[number];

/** 起訖地點／車輛自由字串長度上限（去識別後）。 */
export const TRANSPORT_PLACE_MAX = 200;
export const TRANSPORT_VEHICLE_MAX = 64;
export const TRANSPORT_NOTE_MAX = 1000;

/** POST body（便利欄位；伺服器映射為 FHIR Basic）。 */
export interface SubmitTransportBody {
  /** 住民 id（必填）。 */
  patientId?: unknown;
  /** 方向：須為 TRANSPORT_DIRECTIONS 之一（硬擋）。 */
  direction?: unknown;
  /** 排定時間 ISO8601（必填；Date.parse 驗）。 */
  scheduledTime?: unknown;
  /** 起點描述（必填；經去識別）。 */
  fromText?: unknown;
  /** 迄點描述（必填；經去識別）。 */
  toText?: unknown;
  /** 車輛（選填；如 "復康巴士 A"）。 */
  vehicle?: unknown;
  /** 司機 Practitioner id（選填）。 */
  driverId?: unknown;
  /** 狀態：須為 TRANSPORT_STATUSES 之一（硬擋）。 */
  status?: unknown;
  /** 備註（選填；經去識別）。 */
  note?: unknown;
}
