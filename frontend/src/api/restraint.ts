import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const RESTRAINT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint';
const RESTRAINT_CONSENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint-consent';

export const RESTRAINT_TYPES = ['bed-rail', 'limb', 'vest', 'wheelchair-belt', 'mitt', 'other'] as const;
export type RestraintType = (typeof RESTRAINT_TYPES)[number];

export interface RestraintInput {
  patientId: string;
  restraintType: RestraintType;
  reason: string;
  familyConsent: boolean;
  note?: string;
}

export interface RestraintRow {
  id: string;
  restraintType: RestraintType | null;
  familyConsent: boolean | null;
  note: string;
  effectiveDateTime: string;
}

interface RestraintResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; valueBoolean?: unknown }>;
  note?: Array<{ text?: unknown }>;
}

export type RestraintBoardRow = RestraintRow & { patientId: string };

function patientIdOf(ref: unknown): string {
  return typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
}

/** 單位約束看板：列全機構約束（跨住民，附住民 id）。僅機構員工可用。失敗一律丟。 */
export async function listRestraintBoard(): Promise<RestraintBoardRow[]> {
  const res = await fetch(`${API_BASE}/restraints/board`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: RestraintBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as RestraintResource;
    const row = toRow(r);
    if (row) rows.push({ ...row, patientId: patientIdOf(r.subject?.reference) });
  }
  return rows;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `rst-${c.randomUUID()}`;
  return `rst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`restraint: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`restraint: ${action} 回應無效`);
  }
}

function isRestraint(r: RestraintResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === RESTRAINT_CODE_SYSTEM);
}

function typeOf(value: unknown): RestraintType | null {
  const s = typeof value === 'string' ? value : '';
  return (RESTRAINT_TYPES as readonly string[]).includes(s) ? (s as RestraintType) : null;
}

function consentOf(r: RestraintResource): boolean | null {
  for (const comp of r.component ?? []) {
    const isConsent = (comp.code?.coding ?? []).some((c) => c.system === RESTRAINT_CONSENT_SYSTEM);
    if (isConsent && typeof comp.valueBoolean === 'boolean') return comp.valueBoolean;
  }
  return null;
}

function toRow(r: RestraintResource): RestraintRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isRestraint(r)) return null;
  return {
    id: r.id,
    restraintType: typeOf(r.valueString),
    familyConsent: consentOf(r),
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
  };
}

/** 建立一筆身體約束紀錄（後端方式白名單＋同意必填＋病人隔離＋readback）。失敗一律丟。 */
export async function createRestraint(input: RestraintInput): Promise<RestraintRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('restraint: 個案識別碼無效');
  if (input.reason.trim() === '') throw new Error('restraint: 約束原因必填');
  const res = await fetch(`${API_BASE}/restraints`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      restraintType: input.restraintType,
      reason: input.reason.trim(),
      familyConsent: input.familyConsent,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('restraint: POST 回應無效');
  const row = toRow((result as { resource: RestraintResource }).resource);
  if (!row) throw new Error('restraint: 回應非約束 Observation');
  return row;
}

/** 列個案身體約束紀錄。失敗一律丟。 */
export async function listRestraints(patientId: string): Promise<RestraintRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('restraint: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/restraints/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: RestraintRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as RestraintResource);
    if (row) rows.push(row);
  }
  return rows;
}
