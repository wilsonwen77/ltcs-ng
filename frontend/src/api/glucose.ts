import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const GLUCOSE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose';
const GLUCOSE_TIMING_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose-timing';

export const GLUCOSE_TIMINGS = ['fasting', 'pre-meal', 'post-meal', 'bedtime', 'random'] as const;
export type GlucoseTiming = (typeof GLUCOSE_TIMINGS)[number];
export const GLUCOSE_MIN_MGDL = 20;
export const GLUCOSE_MAX_MGDL = 600;
export const GLUCOSE_HYPO_MGDL = 70;
export const GLUCOSE_HYPER_MGDL = 180;

export interface GlucoseInput {
  patientId: string;
  valueMgdl: number;
  timing: GlucoseTiming;
  note?: string;
}

export interface GlucoseRow {
  id: string;
  valueMgdl: number | null;
  timing: GlucoseTiming | null;
  effectiveDateTime: string;
  note: string;
}

interface GlucoseResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueQuantity?: { value?: unknown };
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  note?: Array<{ text?: unknown }>;
}

/** 血糖異常判讀（低血糖/高血糖/正常），供前端標示。 */
export function glucoseLevel(v: number | null): 'low' | 'high' | 'normal' | null {
  if (v == null) return null;
  if (v < GLUCOSE_HYPO_MGDL) return 'low';
  if (v > GLUCOSE_HYPER_MGDL) return 'high';
  return 'normal';
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `glu-${c.randomUUID()}`;
  return `glu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`glucose: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`glucose: ${action} 回應無效`);
  }
}

function isGlucose(r: GlucoseResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === GLUCOSE_CODE_SYSTEM);
}

function timingOf(r: GlucoseResource): GlucoseTiming | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === GLUCOSE_TIMING_SYSTEM && typeof c.code === 'string' && (GLUCOSE_TIMINGS as readonly string[]).includes(c.code)) {
        return c.code as GlucoseTiming;
      }
    }
  }
  return null;
}

function toRow(r: GlucoseResource): GlucoseRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isGlucose(r)) return null;
  const v = r.valueQuantity?.value;
  return {
    id: r.id,
    valueMgdl: typeof v === 'number' ? v : null,
    timing: timingOf(r),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆血糖紀錄（後端數值範圍/時機白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createGlucose(input: GlucoseInput): Promise<GlucoseRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('glucose: 個案識別碼無效');
  if (!Number.isInteger(input.valueMgdl) || input.valueMgdl < GLUCOSE_MIN_MGDL || input.valueMgdl > GLUCOSE_MAX_MGDL) {
    throw new Error('glucose: 血糖值須為整數 20–600 mg/dL');
  }
  const res = await fetch(`${API_BASE}/glucoses`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      valueMgdl: input.valueMgdl,
      timing: input.timing,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('glucose: POST 回應無效');
  const row = toRow((result as { resource: GlucoseResource }).resource);
  if (!row) throw new Error('glucose: 回應非血糖 Observation');
  return row;
}

/** 列個案血糖紀錄。失敗一律丟。 */
export async function listGlucoses(patientId: string): Promise<GlucoseRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('glucose: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/glucoses/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: GlucoseRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as GlucoseResource);
    if (row) rows.push(row);
  }
  return rows;
}
