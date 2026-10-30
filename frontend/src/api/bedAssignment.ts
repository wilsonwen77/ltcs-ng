import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const BED_ASSIGNMENT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-bed-assignment';
const BED_STATUS_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-bed-assignment-status';

export const BED_STATUSES = ['assigned', 'transferred', 'vacated'] as const;
export type BedStatus = (typeof BED_STATUSES)[number];

export interface BedAssignmentInput {
  patientId: string;
  bedLabel: string;
  status: BedStatus;
  floor?: string;
  room?: string;
  note?: string;
}

export interface BedAssignmentRow {
  id: string;
  bedLabel: string;
  status: BedStatus | null;
  floor: string;
  room: string;
  effectiveDateTime: string;
  note: string;
}

interface BedResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; valueString?: unknown }>;
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `ba-${c.randomUUID()}`;
  return `ba-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`bed-assignment: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`bed-assignment: ${action} 回應無效`);
  }
}

function isBed(r: BedResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === BED_ASSIGNMENT_CODE_SYSTEM);
}

function statusOf(r: BedResource): BedStatus | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === BED_STATUS_SYSTEM && typeof c.code === 'string' && (BED_STATUSES as readonly string[]).includes(c.code)) {
        return c.code as BedStatus;
      }
    }
  }
  return null;
}

function ctxOf(r: BedResource, key: 'floor' | 'room'): string {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === BED_ASSIGNMENT_CODE_SYSTEM && c.code === key && typeof comp.valueString === 'string') return comp.valueString;
    }
  }
  return '';
}

function toRow(r: BedResource): BedAssignmentRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isBed(r)) return null;
  return {
    id: r.id,
    bedLabel: typeof r.valueString === 'string' ? r.valueString : '',
    status: statusOf(r),
    floor: ctxOf(r, 'floor'),
    room: ctxOf(r, 'room'),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆床位指派紀錄（後端狀態白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createBedAssignment(input: BedAssignmentInput): Promise<BedAssignmentRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('bed-assignment: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/bed-assignments`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      bedLabel: input.bedLabel,
      status: input.status,
      ...(input.floor && input.floor.trim() !== '' ? { floor: input.floor.trim() } : {}),
      ...(input.room && input.room.trim() !== '' ? { room: input.room.trim() } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('bed-assignment: POST 回應無效');
  const row = toRow((result as { resource: BedResource }).resource);
  if (!row) throw new Error('bed-assignment: 回應非床位 Observation');
  return row;
}

/** 列個案床位指派紀錄。失敗一律丟。 */
export async function listBedAssignments(patientId: string): Promise<BedAssignmentRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('bed-assignment: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/bed-assignments/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: BedAssignmentRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as BedResource);
    if (row) rows.push(row);
  }
  return rows;
}
