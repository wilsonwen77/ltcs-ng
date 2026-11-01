import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

/** 照護活動類別（與後端 SERVICE_ACTIVITIES 一致）。 */
export const SERVICE_ACTIVITIES = [
  'bathing', 'repositioning', 'feeding', 'toileting', 'medication-assist',
  'vital-signs', 'rehab-assist', 'escort', 'companionship',
] as const;
export type ServiceActivity = (typeof SERVICE_ACTIVITIES)[number];

const ACTIVITY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-service-activity';

export interface ServiceRecordInput {
  patientId: string;
  activity: ServiceActivity;
  performerId?: string;
  note?: string;
  performedDateTime?: string;
}

export interface ProcedureResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  performedDateTime?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  note?: Array<{ text?: unknown }>;
  performer?: Array<{ actor?: { reference?: unknown } }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `svc-${c.randomUUID()}`;
  return `svc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`service-record: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`service-record: ${action} 回應無效`);
  }
}

export function activityOf(p: ProcedureResource): ServiceActivity | null {
  for (const c of p.code?.coding ?? []) {
    if (c.system === ACTIVITY_SYSTEM && typeof c.code === 'string' && (SERVICE_ACTIVITIES as readonly string[]).includes(c.code)) {
      return c.code as ServiceActivity;
    }
  }
  return null;
}

/** 建立一筆服務紀錄（經後端活動白名單硬擋＋病人隔離＋readback）。失敗一律丟。 */
export async function createServiceRecord(input: ServiceRecordInput): Promise<ProcedureResource> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('service-record: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/service-records`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      activity: input.activity,
      ...(input.performerId ? { performerId: input.performerId } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
      ...(input.performedDateTime ? { performedDateTime: input.performedDateTime } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('service-record: POST 回應無效');
  const resource = (result as { resource: ProcedureResource }).resource;
  if (resource?.resourceType !== 'Procedure') throw new Error('service-record: 回應非 Procedure');
  return resource;
}

/** 列個案服務紀錄。失敗一律丟。 */
export async function listServiceRecords(patientId: string, activity?: ServiceActivity): Promise<ProcedureResource[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('service-record: 個案識別碼無效');
  const params = new URLSearchParams({ patientId });
  if (activity) params.set('activity', activity);
  const res = await fetch(`${API_BASE}/service-records/active?${params.toString()}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  return Array.isArray(body.entries) ? (body.entries as ProcedureResource[]) : [];
}
