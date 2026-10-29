import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const SHIFT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-shift';

export const SHIFTS = ['day', 'evening', 'night'] as const;
export type Shift = (typeof SHIFTS)[number];
export const HANDOVER_PRIORITIES = ['routine', 'urgent'] as const;
export type HandoverPriority = (typeof HANDOVER_PRIORITIES)[number];

export interface HandoverInput {
  patientId: string;
  shift: Shift;
  note: string;
  priority?: HandoverPriority;
}

export interface HandoverRow {
  id: string;
  shift: Shift | null;
  note: string;
  priority: HandoverPriority;
  sent: string;
}

interface CommunicationResource {
  resourceType?: unknown;
  id?: unknown;
  sent?: unknown;
  priority?: unknown;
  subject?: { reference?: unknown };
  category?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
  payload?: Array<{ contentString?: unknown }>;
}

/** 看板列（跨住民，附住民 id）。 */
export type HandoverBoardRow = HandoverRow & { patientId: string };

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `hand-${c.randomUUID()}`;
  return `hand-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`handover: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`handover: ${action} 回應無效`);
  }
}

function shiftOf(cats: CommunicationResource['category'] = []): Shift | null {
  for (const c of cats) {
    for (const coding of c.coding ?? []) {
      if (coding.system === SHIFT_SYSTEM && typeof coding.code === 'string' && (SHIFTS as readonly string[]).includes(coding.code)) {
        return coding.code as Shift;
      }
    }
  }
  return null;
}

/** 建立一筆交班紀錄（後端班別白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createHandover(input: HandoverInput): Promise<{ id: string }> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('handover: 個案識別碼無效');
  if (input.note.trim() === '') throw new Error('handover: 交班內容必填');
  const res = await fetch(`${API_BASE}/handovers`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      shift: input.shift,
      note: input.note.trim(),
      ...(input.priority ? { priority: input.priority } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('handover: POST 回應無效');
  const resource = (result as { resource: { resourceType?: unknown; id?: unknown } }).resource;
  if (resource?.resourceType !== 'Communication' || typeof resource.id !== 'string') throw new Error('handover: 回應非 Communication');
  return { id: resource.id };
}

function patientIdOf(subject: CommunicationResource['subject']): string {
  const ref = subject?.reference;
  return typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
}

/** 單位交班看板：列全機構交班（跨住民，附住民 id）。僅機構員工（user 層）可用。失敗一律丟。 */
export async function listHandoverBoard(): Promise<HandoverBoardRow[]> {
  const res = await fetch(`${API_BASE}/handovers/board`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: HandoverBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as CommunicationResource;
    if (r?.resourceType !== 'Communication' || typeof r.id !== 'string') continue;
    rows.push({
      id: r.id,
      patientId: patientIdOf(r.subject),
      shift: shiftOf(r.category),
      note: typeof r.payload?.[0]?.contentString === 'string' ? (r.payload[0].contentString as string) : '',
      priority: r.priority === 'urgent' ? 'urgent' : 'routine',
      sent: typeof r.sent === 'string' ? r.sent : '',
    });
  }
  return rows;
}

/** 列個案交班紀錄（最新在前）。失敗一律丟。 */
export async function listHandovers(patientId: string): Promise<HandoverRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('handover: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/handovers/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: HandoverRow[] = [];
  for (const entry of entries) {
    const r = entry as CommunicationResource;
    if (r?.resourceType !== 'Communication' || typeof r.id !== 'string') continue;
    rows.push({
      id: r.id,
      shift: shiftOf(r.category),
      note: typeof r.payload?.[0]?.contentString === 'string' ? (r.payload[0].contentString as string) : '',
      priority: r.priority === 'urgent' ? 'urgent' : 'routine',
      sent: typeof r.sent === 'string' ? r.sent : '',
    });
  }
  return rows;
}
