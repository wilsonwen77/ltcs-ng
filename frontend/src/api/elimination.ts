import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const ELIMINATION_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination';
const ELIMINATION_TRAIT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-trait';
const CONTINENCE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-continence';

export const ELIMINATION_KINDS = ['bowel', 'urine'] as const;
export type EliminationKind = (typeof ELIMINATION_KINDS)[number];
export const STOOL_TRAITS = ['stool-hard', 'stool-normal', 'stool-loose', 'stool-watery'] as const;
export const URINE_TRAITS = ['urine-normal', 'urine-scant', 'urine-excess', 'urine-blood', 'urine-turbid'] as const;
export const ELIMINATION_TRAITS = [...STOOL_TRAITS, ...URINE_TRAITS, 'none'] as const;
export type EliminationTrait = (typeof ELIMINATION_TRAITS)[number];
export const CONTINENCE_STATES = ['continent', 'incontinent'] as const;
export type ContinenceState = (typeof CONTINENCE_STATES)[number];

/** 依種類回傳可選性狀（含 none）。 */
export function traitsFor(kind: EliminationKind): EliminationTrait[] {
  return kind === 'bowel' ? [...STOOL_TRAITS, 'none'] : [...URINE_TRAITS, 'none'];
}

export interface EliminationInput {
  patientId: string;
  kind: EliminationKind;
  trait: EliminationTrait;
  continence: ContinenceState;
  note?: string;
}

export interface EliminationRow {
  id: string;
  kind: EliminationKind | null;
  trait: EliminationTrait | null;
  continence: ContinenceState | null;
  effectiveDateTime: string;
  note: string;
}

interface EliminationResource {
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
  if (c?.randomUUID) return `elm-${c.randomUUID()}`;
  return `elm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`elimination: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`elimination: ${action} 回應無效`);
  }
}

function isElimination(r: EliminationResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === ELIMINATION_CODE_SYSTEM);
}

function kindOf(value: unknown): EliminationKind | null {
  const s = typeof value === 'string' ? value : '';
  return (ELIMINATION_KINDS as readonly string[]).includes(s) ? (s as EliminationKind) : null;
}

function codeFrom(r: EliminationResource, system: string): string | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === system && typeof c.code === 'string') return c.code;
    }
  }
  return null;
}

function toRow(r: EliminationResource): EliminationRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isElimination(r)) return null;
  const traitCode = codeFrom(r, ELIMINATION_TRAIT_SYSTEM);
  const contCode = codeFrom(r, CONTINENCE_SYSTEM);
  return {
    id: r.id,
    kind: kindOf(r.valueString),
    trait: traitCode && (ELIMINATION_TRAITS as readonly string[]).includes(traitCode) ? (traitCode as EliminationTrait) : null,
    continence: contCode && (CONTINENCE_STATES as readonly string[]).includes(contCode) ? (contCode as ContinenceState) : null,
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆排泄照護紀錄（後端種類/性狀白名單＋一致性＋病人隔離＋readback）。失敗一律丟。 */
export async function createElimination(input: EliminationInput): Promise<EliminationRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('elimination: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/eliminations`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      kind: input.kind,
      trait: input.trait,
      continence: input.continence,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('elimination: POST 回應無效');
  const row = toRow((result as { resource: EliminationResource }).resource);
  if (!row) throw new Error('elimination: 回應非排泄 Observation');
  return row;
}

/** 列個案排泄紀錄。失敗一律丟。 */
export async function listEliminations(patientId: string): Promise<EliminationRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('elimination: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/eliminations/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: EliminationRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as EliminationResource);
    if (row) rows.push(row);
  }
  return rows;
}
