import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const CONDITION_CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-category';

export const CONDITION_CATEGORIES = ['problem-list-item', 'encounter-diagnosis'] as const;
export type ConditionCategory = (typeof CONDITION_CATEGORIES)[number];
export const CONDITION_SEVERITIES = ['mild', 'moderate', 'severe'] as const;
export type ConditionSeverity = (typeof CONDITION_SEVERITIES)[number];

export interface ConditionInput {
  patientId: string;
  problem: string;
  category: ConditionCategory;
  severity?: ConditionSeverity;
  note?: string;
}

export interface ConditionRow {
  id: string;
  problem: string;
  category: ConditionCategory | null;
  severity: ConditionSeverity | null;
  onsetDateTime: string;
}

interface ConditionResource {
  resourceType?: unknown;
  id?: unknown;
  onsetDateTime?: unknown;
  code?: { text?: unknown };
  severity?: { text?: unknown };
  category?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `cond-${c.randomUUID()}`;
  return `cond-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`condition: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`condition: ${action} 回應無效`);
  }
}

function categoryOf(cats: ConditionResource['category'] = []): ConditionCategory | null {
  for (const c of cats) {
    for (const coding of c.coding ?? []) {
      if (coding.system === CONDITION_CATEGORY_SYSTEM && typeof coding.code === 'string'
        && (CONDITION_CATEGORIES as readonly string[]).includes(coding.code)) {
        return coding.code as ConditionCategory;
      }
    }
  }
  return null;
}

function severityOf(value: unknown): ConditionSeverity | null {
  const s = typeof value === 'string' ? value : '';
  return (CONDITION_SEVERITIES as readonly string[]).includes(s) ? (s as ConditionSeverity) : null;
}

function toRow(r: ConditionResource): ConditionRow | null {
  if (r?.resourceType !== 'Condition' || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    problem: typeof r.code?.text === 'string' ? r.code.text : '',
    category: categoryOf(r.category),
    severity: severityOf(r.severity?.text),
    onsetDateTime: typeof r.onsetDateTime === 'string' ? r.onsetDateTime : '',
  };
}

/** 建立一筆問題/診斷（後端分類白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createCondition(input: ConditionInput): Promise<ConditionRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('condition: 個案識別碼無效');
  if (input.problem.trim() === '') throw new Error('condition: 問題/診斷必填');
  const res = await fetch(`${API_BASE}/conditions`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      problem: input.problem.trim(),
      category: input.category,
      ...(input.severity ? { severity: input.severity } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('condition: POST 回應無效');
  const row = toRow((result as { resource: ConditionResource }).resource);
  if (!row) throw new Error('condition: 回應非 Condition');
  return row;
}

/** 列個案問題清單。失敗一律丟。 */
export async function listConditions(patientId: string): Promise<ConditionRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('condition: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/conditions/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: ConditionRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as ConditionResource);
    if (row) rows.push(row);
  }
  return rows;
}
