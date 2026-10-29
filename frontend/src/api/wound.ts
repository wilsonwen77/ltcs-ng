import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const WOUND_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-assessment';
const WOUND_SITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-site';

export const WOUND_SITES = [
  'sacrum', 'heel', 'hip', 'ischium', 'elbow', 'shoulder-blade', 'occiput', 'ankle', 'other',
] as const;
export type WoundSite = (typeof WOUND_SITES)[number];

export const WOUND_STAGES = [
  'stage-1', 'stage-2', 'stage-3', 'stage-4', 'unstageable', 'deep-tissue-injury', 'healed',
] as const;
export type WoundStage = (typeof WOUND_STAGES)[number];

export interface WoundInput {
  patientId: string;
  site: WoundSite;
  stage: WoundStage;
  note?: string;
}

export interface WoundRow {
  id: string;
  site: WoundSite | null;
  stage: WoundStage | null;
  effectiveDateTime: string;
  note: string;
}

interface WoundResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  bodySite?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  note?: Array<{ text?: unknown }>;
}

export type WoundBoardRow = WoundRow & { patientId: string };

/** 單位壓瘡看板：列全機構壓瘡（跨住民，附住民 id）。僅機構員工可用。失敗一律丟。 */
export async function listWoundBoard(): Promise<WoundBoardRow[]> {
  const res = await fetch(`${API_BASE}/wounds/board`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: WoundBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as WoundResource;
    const row = toRow(r);
    const ref = r.subject?.reference;
    const patientId = typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
    if (row) rows.push({ ...row, patientId });
  }
  return rows;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `wnd-${c.randomUUID()}`;
  return `wnd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`wound: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`wound: ${action} 回應無效`);
  }
}

function siteOf(cods: WoundResource['bodySite'] = {}): WoundSite | null {
  for (const c of cods?.coding ?? []) {
    if (c.system === WOUND_SITE_SYSTEM && typeof c.code === 'string' && (WOUND_SITES as readonly string[]).includes(c.code)) {
      return c.code as WoundSite;
    }
  }
  return null;
}

function stageOf(value: unknown): WoundStage | null {
  const s = typeof value === 'string' ? value : '';
  return (WOUND_STAGES as readonly string[]).includes(s) ? (s as WoundStage) : null;
}

function isWound(r: WoundResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === WOUND_CODE_SYSTEM);
}

function toRow(r: WoundResource): WoundRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isWound(r)) return null;
  return {
    id: r.id,
    site: siteOf(r.bodySite),
    stage: stageOf(r.valueString),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆壓瘡紀錄（後端部位/分期白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createWound(input: WoundInput): Promise<WoundRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('wound: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/wounds`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      site: input.site,
      stage: input.stage,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('wound: POST 回應無效');
  const row = toRow((result as { resource: WoundResource }).resource);
  if (!row) throw new Error('wound: 回應非壓瘡 Observation');
  return row;
}

/** 列個案壓瘡紀錄。失敗一律丟。 */
export async function listWounds(patientId: string): Promise<WoundRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('wound: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/wounds/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: WoundRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as WoundResource);
    if (row) rows.push(row);
  }
  return rows;
}
