import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const PAIN_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-assessment';
const PAIN_SITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-site';

export const PAIN_SITES = ['head', 'chest', 'abdomen', 'back', 'limbs', 'joints', 'wound', 'other', 'unspecified'] as const;
export type PainSite = (typeof PAIN_SITES)[number];

export interface PainInput {
  patientId: string;
  score: number;
  site: PainSite;
  note?: string;
}

export interface PainRow {
  id: string;
  score: number | null;
  site: PainSite | null;
  effectiveDateTime: string;
  note: string;
}

interface PainResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueInteger?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `pain-${c.randomUUID()}`;
  return `pain-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`pain: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`pain: ${action} 回應無效`);
  }
}

function isPain(r: PainResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === PAIN_CODE_SYSTEM);
}

function siteOf(r: PainResource): PainSite | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === PAIN_SITE_SYSTEM && typeof c.code === 'string' && (PAIN_SITES as readonly string[]).includes(c.code)) {
        return c.code as PainSite;
      }
    }
  }
  return null;
}

function toRow(r: PainResource): PainRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isPain(r)) return null;
  return {
    id: r.id,
    score: typeof r.valueInteger === 'number' ? r.valueInteger : null,
    site: siteOf(r),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆疼痛評估（後端分數值域＋部位白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createPain(input: PainInput): Promise<PainRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('pain: 個案識別碼無效');
  if (!Number.isInteger(input.score) || input.score < 0 || input.score > 10) throw new Error('pain: 分數需整數 0–10');
  const res = await fetch(`${API_BASE}/pain-assessments`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      score: input.score,
      site: input.site,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('pain: POST 回應無效');
  const row = toRow((result as { resource: PainResource }).resource);
  if (!row) throw new Error('pain: 回應非疼痛 Observation');
  return row;
}

/** 列個案疼痛評估。失敗一律丟。 */
export async function listPains(patientId: string): Promise<PainRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('pain: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/pain-assessments/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: PainRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as PainResource);
    if (row) rows.push(row);
  }
  return rows;
}
