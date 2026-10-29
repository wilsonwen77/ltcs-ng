import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const DEVICE_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-assistive-device';

export const DEVICE_TYPES = [
  'wheelchair', 'walker', 'cane', 'hearing-aid', 'dentures', 'glasses',
  'hospital-bed', 'oxygen', 'nasogastric-tube', 'urinary-catheter', 'other',
] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export interface DeviceInput {
  patientId: string;
  deviceType: DeviceType;
  note?: string;
}

export interface DeviceRow {
  id: string;
  deviceType: DeviceType | null;
  note: string;
  recordedOn: string;
}

interface DeviceResource {
  resourceType?: unknown;
  id?: unknown;
  recordedOn?: unknown;
  device?: { concept?: { coding?: Array<{ system?: unknown; code?: unknown }> } };
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `dev-${c.randomUUID()}`;
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`device: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`device: ${action} 回應無效`);
  }
}

export function deviceTypeOf(r: DeviceResource): DeviceType | null {
  for (const c of r.device?.concept?.coding ?? []) {
    if (c.system === DEVICE_TYPE_SYSTEM && typeof c.code === 'string' && (DEVICE_TYPES as readonly string[]).includes(c.code)) {
      return c.code as DeviceType;
    }
  }
  return null;
}

function toRow(r: DeviceResource): DeviceRow | null {
  if (r?.resourceType !== 'DeviceUseStatement' || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    deviceType: deviceTypeOf(r),
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
    recordedOn: typeof r.recordedOn === 'string' ? r.recordedOn : '',
  };
}

/** 建立一筆輔具使用（後端類別白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createDevice(input: DeviceInput): Promise<DeviceRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('device: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/device-uses`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      deviceType: input.deviceType,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('device: POST 回應無效');
  const row = toRow((result as { resource: DeviceResource }).resource);
  if (!row) throw new Error('device: 回應非 DeviceUseStatement');
  return row;
}

/** 列個案輔具。失敗一律丟。 */
export async function listDevices(patientId: string): Promise<DeviceRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('device: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/device-uses/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: DeviceRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as DeviceResource);
    if (row) rows.push(row);
  }
  return rows;
}
