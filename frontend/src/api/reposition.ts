import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const REPOSITION_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition';
const SKIN_CHECK_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition-skin-check';

export const POSITIONS = ['supine', 'left-lateral', 'right-lateral', 'prone', 'fowler', 'sitting'] as const;
export type Position = (typeof POSITIONS)[number];
export const SKIN_CHECKS = ['intact', 'redness', 'broken', 'not-checked'] as const;
export type SkinCheck = (typeof SKIN_CHECKS)[number];

export interface RepositionInput {
  patientId: string;
  position: Position;
  skinCheck: SkinCheck;
  note?: string;
}

export interface RepositionRow {
  id: string;
  position: Position | null;
  skinCheck: SkinCheck | null;
  effectiveDateTime: string;
  note: string;
}

interface RepositionResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `rps-${c.randomUUID()}`;
  return `rps-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`reposition: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`reposition: ${action} 回應無效`);
  }
}

function isReposition(r: RepositionResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === REPOSITION_CODE_SYSTEM);
}

function positionOf(value: unknown): Position | null {
  const s = typeof value === 'string' ? value : '';
  return (POSITIONS as readonly string[]).includes(s) ? (s as Position) : null;
}

function skinCheckOf(r: RepositionResource): SkinCheck | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === SKIN_CHECK_SYSTEM && typeof c.code === 'string' && (SKIN_CHECKS as readonly string[]).includes(c.code)) {
        return c.code as SkinCheck;
      }
    }
  }
  return null;
}

function toRow(r: RepositionResource): RepositionRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isReposition(r)) return null;
  return {
    id: r.id,
    position: positionOf(r.valueString),
    skinCheck: skinCheckOf(r),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆翻身擺位紀錄（後端姿勢/皮膚白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createReposition(input: RepositionInput): Promise<RepositionRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('reposition: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/repositions`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      position: input.position,
      skinCheck: input.skinCheck,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('reposition: POST 回應無效');
  const row = toRow((result as { resource: RepositionResource }).resource);
  if (!row) throw new Error('reposition: 回應非翻身 Observation');
  return row;
}

/** 列個案翻身紀錄。失敗一律丟。 */
export async function listRepositions(patientId: string): Promise<RepositionRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('reposition: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/repositions/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: RepositionRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as RepositionResource);
    if (row) rows.push(row);
  }
  return rows;
}
