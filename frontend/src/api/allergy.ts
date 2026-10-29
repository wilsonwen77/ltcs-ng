import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

export const ALLERGY_CATEGORIES = ['medication', 'food', 'environment', 'biologic'] as const;
export type AllergyCategory = (typeof ALLERGY_CATEGORIES)[number];
export const ALLERGY_CRITICALITIES = ['low', 'high'] as const;
export type AllergyCriticality = (typeof ALLERGY_CRITICALITIES)[number];

export interface AllergyInput {
  patientId: string;
  substance: string;
  category: AllergyCategory;
  criticality?: AllergyCriticality;
  reaction?: string;
}

export interface AllergyRow {
  id: string;
  substance: string;
  category: AllergyCategory | null;
  criticality: AllergyCriticality;
  reaction: string;
}

interface AllergyResource {
  resourceType?: unknown;
  id?: unknown;
  criticality?: unknown;
  category?: unknown;
  patient?: { reference?: unknown };
  code?: { text?: unknown };
  reaction?: Array<{ manifestation?: Array<{ text?: unknown }> }>;
}

export type AllergyBoardRow = AllergyRow & { patientId: string };

/** 單位過敏看板：列全機構過敏（跨住民，附住民 id）。僅機構員工可用。失敗一律丟。 */
export async function listAllergyBoard(): Promise<AllergyBoardRow[]> {
  const res = await fetch(`${API_BASE}/allergies/board`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: AllergyBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as AllergyResource;
    const row = toRow(r);
    const ref = r.patient?.reference;
    const patientId = typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
    if (row) rows.push({ ...row, patientId });
  }
  return rows;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `alg-${c.randomUUID()}`;
  return `alg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`allergy: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`allergy: ${action} 回應無效`);
  }
}

function categoryOf(value: unknown): AllergyCategory | null {
  if (!Array.isArray(value)) return null;
  for (const c of value) {
    if (typeof c === 'string' && (ALLERGY_CATEGORIES as readonly string[]).includes(c)) return c as AllergyCategory;
  }
  return null;
}

function toRow(r: AllergyResource): AllergyRow | null {
  if (r?.resourceType !== 'AllergyIntolerance' || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    substance: typeof r.code?.text === 'string' ? r.code.text : '',
    category: categoryOf(r.category),
    criticality: r.criticality === 'high' ? 'high' : 'low',
    reaction: typeof r.reaction?.[0]?.manifestation?.[0]?.text === 'string' ? (r.reaction[0].manifestation![0].text as string) : '',
  };
}

/** 取藥物類過敏原名稱（供給藥畫面安全提醒；高風險排前）。 */
export function medicationAllergyNames(rows: AllergyRow[]): string[] {
  return rows
    .filter((r) => r.category === 'medication')
    .sort((a, b) => (a.criticality === b.criticality ? 0 : a.criticality === 'high' ? -1 : 1))
    .map((r) => r.substance);
}

/** 建立一筆過敏（後端分類白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createAllergy(input: AllergyInput): Promise<AllergyRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('allergy: 個案識別碼無效');
  if (input.substance.trim() === '') throw new Error('allergy: 過敏原必填');
  const res = await fetch(`${API_BASE}/allergies`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      substance: input.substance.trim(),
      category: input.category,
      ...(input.criticality ? { criticality: input.criticality } : {}),
      ...(input.reaction && input.reaction.trim() !== '' ? { reaction: input.reaction.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('allergy: POST 回應無效');
  const row = toRow((result as { resource: AllergyResource }).resource);
  if (!row) throw new Error('allergy: 回應非 AllergyIntolerance');
  return row;
}

/** 列個案過敏。失敗一律丟。 */
export async function listAllergies(patientId: string): Promise<AllergyRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('allergy: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/allergies/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: AllergyRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as AllergyResource);
    if (row) rows.push(row);
  }
  return rows;
}
