import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const HYGIENE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene';
const SKIN_OBS_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene-skin-obs';

export const HYGIENE_TYPES = ['tub-bath', 'shower', 'bed-bath', 'perineal-care', 'oral-care', 'hair-wash', 'partial-wash'] as const;
export type HygieneType = (typeof HYGIENE_TYPES)[number];
export const SKIN_OBSERVATIONS = ['normal', 'dry', 'redness', 'rash', 'wound', 'not-observed'] as const;
export type SkinObservation = (typeof SKIN_OBSERVATIONS)[number];

export interface HygieneInput {
  patientId: string;
  hygieneType: HygieneType;
  skinObservation: SkinObservation;
  note?: string;
}

export interface HygieneRow {
  id: string;
  hygieneType: HygieneType | null;
  skinObservation: SkinObservation | null;
  effectiveDateTime: string;
  note: string;
}

interface HygieneResource {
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
  if (c?.randomUUID) return `hyg-${c.randomUUID()}`;
  return `hyg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`hygiene: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`hygiene: ${action} 回應無效`);
  }
}

function isHygiene(r: HygieneResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === HYGIENE_CODE_SYSTEM);
}

function typeOf(value: unknown): HygieneType | null {
  const s = typeof value === 'string' ? value : '';
  return (HYGIENE_TYPES as readonly string[]).includes(s) ? (s as HygieneType) : null;
}

function skinOf(r: HygieneResource): SkinObservation | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === SKIN_OBS_SYSTEM && typeof c.code === 'string' && (SKIN_OBSERVATIONS as readonly string[]).includes(c.code)) {
        return c.code as SkinObservation;
      }
    }
  }
  return null;
}

function toRow(r: HygieneResource): HygieneRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isHygiene(r)) return null;
  return {
    id: r.id,
    hygieneType: typeOf(r.valueString),
    skinObservation: skinOf(r),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆沐浴清潔紀錄（後端類型/皮膚白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createHygiene(input: HygieneInput): Promise<HygieneRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('hygiene: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/hygienes`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      hygieneType: input.hygieneType,
      skinObservation: input.skinObservation,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('hygiene: POST 回應無效');
  const row = toRow((result as { resource: HygieneResource }).resource);
  if (!row) throw new Error('hygiene: 回應非清潔 Observation');
  return row;
}

/** 列個案沐浴清潔紀錄。失敗一律丟。 */
export async function listHygienes(patientId: string): Promise<HygieneRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('hygiene: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/hygienes/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: HygieneRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as HygieneResource);
    if (row) rows.push(row);
  }
  return rows;
}
