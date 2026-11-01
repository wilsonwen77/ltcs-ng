/** 輔具登記／申請骨架；只記錄資產、狀態、病人與租戶，不處理金額、額度、給付碼或申報。 */
export const ASSISTIVE_DEVICE_REGISTRATION_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAssistiveDeviceRegistration';
export const ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-assistive-device-registration';
export const ASSISTIVE_DEVICE_REGISTRATION_CODE = 'assistive-device-registration';
export const ASSISTIVE_DEVICE_REGISTRATION_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/assistive-device-registration-idempotency';
export const ASSISTIVE_DEVICE_REGISTRATION_FINGERPRINT_SYSTEM = 'https://ltcs-ng.tw/fhir/assistive-device-registration-request-fingerprint';
export const ASSISTIVE_DEVICE_REGISTRATION_EXT = {
  deviceType: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-type',
  applicationStatus: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-application-status',
  assetId: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-asset-id',
} as const;
export const ASSISTIVE_DEVICE_REGISTRATION_STATUSES = ['requested', 'under-review', 'approved', 'active', 'rejected', 'closed'] as const;
export type AssistiveDeviceRegistrationStatus = (typeof ASSISTIVE_DEVICE_REGISTRATION_STATUSES)[number];
export interface SubmitAssistiveDeviceRegistrationBody { patientId?: unknown; deviceType?: unknown; applicationStatus?: unknown; assetId?: unknown; }
