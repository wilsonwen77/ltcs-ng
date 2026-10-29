import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const LOINC_SYSTEM = 'http://loinc.org';

/** 生理量測型別（與後端 VITAL_TYPES 一致：LOINC＋UCUM 單位）。 */
export const VITAL_TYPES = {
  systolic: { loinc: '8480-6', unit: 'mm[Hg]' },
  diastolic: { loinc: '8462-4', unit: 'mm[Hg]' },
  pulse: { loinc: '8867-4', unit: '/min' },
  temperature: { loinc: '8310-5', unit: 'Cel' },
  'respiratory-rate': { loinc: '9279-1', unit: '/min' },
  spo2: { loinc: '59408-5', unit: '%' },
  'body-weight': { loinc: '29463-7', unit: 'kg' },
  'blood-glucose': { loinc: '2339-0', unit: 'mg/dL' },
} as const;
export type VitalType = keyof typeof VITAL_TYPES;
export const VITAL_TYPE_KEYS = Object.keys(VITAL_TYPES) as VitalType[];
const LOINC_TO_TYPE = new Map<string, VitalType>(VITAL_TYPE_KEYS.map((k) => [VITAL_TYPES[k].loinc, k]));

export interface VitalSignInput {
  patientId: string;
  type: VitalType;
  value: number;
  effectiveDateTime?: string;
  note?: string;
}

export interface VitalRow {
  id: string;
  type: VitalType | null;
  value: number | null;
  unit: string;
  effectiveDateTime: string;
}

interface ObservationResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  valueQuantity?: { value?: unknown; unit?: unknown };
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `vital-${c.randomUUID()}`;
  return `vital-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`vital-sign: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`vital-sign: ${action} 回應無效`);
  }
}

/** 趨勢點（時間毫秒＋值）。 */
export interface TrendPoint {
  t: number;
  value: number;
}

/**
 * 把量測列（最新在前）依型別整理成**時間遞增**的趨勢序列（供折線圖）。
 * 只收數值完整且時間可解析者；每型別至少 1 點。
 */
export function trendByType(rows: VitalRow[]): Map<VitalType, TrendPoint[]> {
  const m = new Map<VitalType, TrendPoint[]>();
  for (const r of rows) {
    if (!r.type || r.value == null) continue;
    const t = Date.parse(r.effectiveDateTime);
    if (Number.isNaN(t)) continue;
    const arr = m.get(r.type) ?? [];
    arr.push({ t, value: r.value });
    m.set(r.type, arr);
  }
  for (const arr of m.values()) arr.sort((a, b) => a.t - b.t);
  return m;
}

/** 每型別最新一筆（供臨床摘要）。rows 不限順序，依時間取最新。 */
export function latestByType(rows: VitalRow[]): Map<VitalType, { value: number; unit: string; t: number }> {
  const m = new Map<VitalType, { value: number; unit: string; t: number }>();
  for (const r of rows) {
    if (!r.type || r.value == null) continue;
    const t = Date.parse(r.effectiveDateTime);
    if (Number.isNaN(t)) continue;
    const cur = m.get(r.type);
    if (!cur || t > cur.t) m.set(r.type, { value: r.value, unit: r.unit, t });
  }
  return m;
}

function typeOf(coding: Array<{ system?: unknown; code?: unknown }> = []): VitalType | null {
  for (const c of coding) {
    if (c.system === LOINC_SYSTEM && typeof c.code === 'string' && LOINC_TO_TYPE.has(c.code)) {
      return LOINC_TO_TYPE.get(c.code) as VitalType;
    }
  }
  return null;
}

/** 建立一筆生理量測（後端型別白名單＋值域硬擋＋病人隔離＋readback）。失敗一律丟。 */
export async function createVitalSign(input: VitalSignInput): Promise<{ id: string }> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('vital-sign: 個案識別碼無效');
  if (!Number.isFinite(input.value)) throw new Error('vital-sign: 量測值須為數字');
  const res = await fetch(`${API_BASE}/vital-signs`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      type: input.type,
      value: input.value,
      ...(input.effectiveDateTime ? { effectiveDateTime: input.effectiveDateTime } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('vital-sign: POST 回應無效');
  const resource = (result as { resource: { resourceType?: unknown; id?: unknown } }).resource;
  if (resource?.resourceType !== 'Observation' || typeof resource.id !== 'string') throw new Error('vital-sign: 回應非 Observation');
  return { id: resource.id };
}

/** 列個案生理量測（最新在前）。失敗一律丟。 */
export async function listVitalSigns(patientId: string): Promise<VitalRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('vital-sign: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/vital-signs/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: VitalRow[] = [];
  for (const entry of entries) {
    const r = entry as ObservationResource;
    if (r?.resourceType !== 'Observation' || typeof r.id !== 'string') continue;
    rows.push({
      id: r.id,
      type: typeOf(r.code?.coding),
      value: typeof r.valueQuantity?.value === 'number' ? r.valueQuantity.value : null,
      unit: typeof r.valueQuantity?.unit === 'string' ? r.valueQuantity.unit : '',
      effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    });
  }
  return rows;
}
