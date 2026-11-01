import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';
import { DEVICE_TYPES, type DeviceType } from './device';
export const REGISTRATION_STATUSES = ['requested','under-review','approved','active','rejected','closed'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];
export async function registerAssistiveDevice(input: { patientId: string; deviceType: DeviceType; applicationStatus: RegistrationStatus; assetId?: string }): Promise<string> {
  if (!isOpaquePatientId(input.patientId) || !DEVICE_TYPES.includes(input.deviceType)) throw new Error('assistive-registration: 識別碼或類別無效');
  const res = await fetch(`${API_BASE}/assistive-device-registrations`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': `adr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }, body: JSON.stringify(input) });
  if (!res.ok) throw new Error(`assistive-registration: ${res.status}`); const body = await res.json() as { resource?: { id?: unknown } }; if (typeof body.resource?.id !== 'string') throw new Error('assistive-registration: 回應無效'); return body.resource.id;
}
