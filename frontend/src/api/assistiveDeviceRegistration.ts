import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';
import { DEVICE_TYPES, type DeviceType } from './device';
export const REGISTRATION_STATUSES = ['requested','under-review','approved','active','rejected','closed'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

/** extension url（與後端 ASSISTIVE_DEVICE_REGISTRATION_EXT 一致）。 */
const EXT = {
  deviceType: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-type',
  applicationStatus: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-application-status',
  assetId: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-asset-id',
} as const;

export interface AssistiveRegistrationRow {
  id: string;
  deviceType: DeviceType | null;
  status: RegistrationStatus | null;
  assetId: string;
}

interface BasicResource {
  resourceType?: unknown;
  id?: unknown;
  extension?: Array<{ url?: unknown; valueCode?: unknown; valueString?: unknown }>;
}

function extCode(exts: BasicResource['extension'], url: string): string {
  const hit = (exts ?? []).find((x) => x.url === url);
  return typeof hit?.valueCode === 'string' ? hit.valueCode : '';
}
function extString(exts: BasicResource['extension'], url: string): string {
  const hit = (exts ?? []).find((x) => x.url === url);
  return typeof hit?.valueString === 'string' ? hit.valueString : '';
}

function toRow(r: BasicResource): AssistiveRegistrationRow | null {
  if (r?.resourceType !== 'Basic' || typeof r.id !== 'string') return null;
  const dt = extCode(r.extension, EXT.deviceType);
  const st = extCode(r.extension, EXT.applicationStatus);
  return {
    id: r.id,
    deviceType: (DEVICE_TYPES as readonly string[]).includes(dt) ? (dt as DeviceType) : null,
    status: (REGISTRATION_STATUSES as readonly string[]).includes(st) ? (st as RegistrationStatus) : null,
    assetId: extString(r.extension, EXT.assetId),
  };
}

export async function registerAssistiveDevice(input: { patientId: string; deviceType: DeviceType; applicationStatus: RegistrationStatus; assetId?: string }): Promise<string> {
  if (!isOpaquePatientId(input.patientId) || !DEVICE_TYPES.includes(input.deviceType)) throw new Error('assistive-registration: 識別碼或類別無效');
  const res = await fetch(`${API_BASE}/assistive-device-registrations`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': `adr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }, body: JSON.stringify(input) });
  if (!res.ok) throw new Error(`assistive-registration: ${res.status}`); const body = await res.json() as { resource?: { id?: unknown } }; if (typeof body.resource?.id !== 'string') throw new Error('assistive-registration: 回應無效'); return body.resource.id;
}

/** 列個案已登記輔具（唯讀；後端已逐物件租戶＋病人隔離）。失敗一律丟。 */
export async function listAssistiveDevices(patientId: string): Promise<AssistiveRegistrationRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('assistive-registration: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/assistive-device-registrations/active?patientId=${encodeURIComponent(patientId)}`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`assistive-registration: ${res.status}`);
  let body: { entries?: unknown };
  try { body = await res.json() as { entries?: unknown }; } catch { throw new Error('assistive-registration: 回應無效'); }
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: AssistiveRegistrationRow[] = [];
  for (const entry of entries) { const row = toRow(entry as BasicResource); if (row) rows.push(row); }
  return rows;
}
