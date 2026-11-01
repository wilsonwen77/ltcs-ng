/** 照顧者支持服務記錄骨架（非給付/非計價）。 */
export const CAREGIVER_SUPPORT_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsCaregiverSupport';
export const CAREGIVER_SUPPORT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-caregiver-support';
export const CAREGIVER_SUPPORT_CODE = 'caregiver-support-record';
export const CAREGIVER_SUPPORT_IDEMPOTENCY_SYSTEM = 'https://ltcs-ng.tw/fhir/caregiver-support-idempotency';

export const CAREGIVER_SUPPORT_TYPES = [
  'case-management', 'skills-training', 'home-guidance', 'respite-support',
  'support-group', 'counselling', 'temporary-relief', 'phone-care',
] as const;
export type CaregiverSupportType = (typeof CAREGIVER_SUPPORT_TYPES)[number];

export interface SubmitCaregiverSupportBody {
  patientId?: unknown;
  relatedPersonId?: unknown;
  supportType?: unknown;
  recordedAt?: unknown;
  note?: unknown;
}
