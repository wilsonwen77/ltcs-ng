import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const FALL_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-event';
const FALL_LOCATION_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-location';

export const FALL_LOCATIONS = ['bedside', 'bathroom', 'corridor', 'dining', 'activity-room', 'outdoor', 'other'] as const;
export type FallLocation = (typeof FALL_LOCATIONS)[number];
export const INJURY_LEVELS = ['none', 'minor', 'major'] as const;
export type InjuryLevel = (typeof INJURY_LEVELS)[number];

export interface FallInput {
  patientId: string;
  location: FallLocation;
  injuryLevel: InjuryLevel;
  note?: string;
}

export interface FallRow {
  id: string;
  location: FallLocation | null;
  injuryLevel: InjuryLevel | null;
  effectiveDateTime: string;
  note: string;
}

interface FallResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  note?: Array<{ text?: unknown }>;
}

export type FallBoardRow = FallRow & { patientId: string };

/** 單位跌倒看板：列全機構跌倒（跨住民，附住民 id）。僅機構員工可用。失敗一律丟。 */
export async function listFallBoard(): Promise<FallBoardRow[]> {
  const res = await fetch(`${API_BASE}/falls/board`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: FallBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as FallResource;
    const row = toRow(r);
    const ref = r.subject?.reference;
    const patientId = typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
    if (row) rows.push({ ...row, patientId });
  }
  return rows;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `fll-${c.randomUUID()}`;
  return `fll-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`fall: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`fall: ${action} 回應無效`);
  }
}

function isFall(r: FallResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === FALL_CODE_SYSTEM);
}

function locationOf(r: FallResource): FallLocation | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === FALL_LOCATION_SYSTEM && typeof c.code === 'string' && (FALL_LOCATIONS as readonly string[]).includes(c.code)) {
        return c.code as FallLocation;
      }
    }
  }
  return null;
}

function injuryOf(value: unknown): InjuryLevel | null {
  const s = typeof value === 'string' ? value : '';
  return (INJURY_LEVELS as readonly string[]).includes(s) ? (s as InjuryLevel) : null;
}

function toRow(r: FallResource): FallRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isFall(r)) return null;
  return {
    id: r.id,
    location: locationOf(r),
    injuryLevel: injuryOf(r.valueString),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆跌倒紀錄（後端地點/傷害白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createFall(input: FallInput): Promise<FallRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('fall: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/falls`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      location: input.location,
      injuryLevel: input.injuryLevel,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('fall: POST 回應無效');
  const row = toRow((result as { resource: FallResource }).resource);
  if (!row) throw new Error('fall: 回應非跌倒 Observation');
  return row;
}

/** 列個案跌倒紀錄。失敗一律丟。 */
export async function listFalls(patientId: string): Promise<FallRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('fall: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/falls/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: FallRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as FallResource);
    if (row) rows.push(row);
  }
  return rows;
}
