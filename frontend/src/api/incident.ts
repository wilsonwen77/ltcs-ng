import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

// 與後端 incident.contract 對齊（前端常數鏡像）。
const INCIDENT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident';
const INCIDENT_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-type';
const INCIDENT_LOCATION_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-location';
const INCIDENT_BODYSITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-bodysite';

export const INCIDENT_TYPES = ['fall', 'pressure-injury', 'choking', 'wander', 'conflict', 'other'] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];
export const INCIDENT_SEVERITIES = ['none', 'minor', 'moderate', 'severe'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_LOCATIONS = ['bedside', 'bathroom', 'corridor', 'dining', 'activity-room', 'room', 'outdoor', 'other'] as const;
export type IncidentLocation = (typeof INCIDENT_LOCATIONS)[number];
export const INCIDENT_BODYSITES = [
  'head', 'face', 'neck', 'chest', 'abdomen', 'back', 'sacrum', 'hip',
  'arm-left', 'arm-right', 'hand-left', 'hand-right', 'leg-left', 'leg-right', 'foot-left', 'foot-right', 'other',
] as const;
export type IncidentBodySite = (typeof INCIDENT_BODYSITES)[number];

// CR-17 法規事件單 enum（定義文字照官方；display 走 i18n）。
export const INCIDENT_ACCIDENT_CATEGORIES = [
  'medication', 'tube', 'fall', 'care-related', 'unexpected-cardiac-arrest',
  'security', 'public-accident', 'violence', 'other',
] as const;
export type IncidentAccidentCategory = (typeof INCIDENT_ACCIDENT_CATEGORIES)[number];
export const INCIDENT_INJURY_SEVERITIES = ['death', 'severe', 'moderate', 'mild', 'none', 'undetermined'] as const;
export type IncidentInjurySeverity = (typeof INCIDENT_INJURY_SEVERITIES)[number];

/** CR-17 法規事件單欄位（選填；一旦填任一，後端法規單模式要求 類別/嚴重度/評估人員/評估日期 四必填）。 */
export interface IncidentRegulatory {
  accidentCategory?: IncidentAccidentCategory;
  injurySeverity?: IncidentInjurySeverity;
  assessorId?: string;
  assessmentDate?: string;
  followUp?: string;
  followUpDate?: string;
  rootCauseAnalysis?: string;
  improvement?: string;
  supervisorId?: string;
}

export interface IncidentInput {
  patientId: string;
  incidentType: IncidentType;
  severity: IncidentSeverity;
  where?: IncidentLocation;
  bodySite?: IncidentBodySite;
  narrative?: string;
  actionTaken?: string;
  /** 發生日期時間 ISO8601（快捷模式省略＝伺服器當下；法規單模式必填）。 */
  occurredAt?: string;
  /** CR-17 法規事件單（選填）。 */
  regulatory?: IncidentRegulatory;
}

export interface IncidentRow {
  id: string;
  incidentType: IncidentType | null;
  severity: IncidentSeverity | null;
  where: IncidentLocation | null;
  bodySite: IncidentBodySite | null;
  effectiveDateTime: string;
  narrative: string;
}
export type IncidentBoardRow = IncidentRow & { patientId: string };

export interface IncidentTaskRow {
  id: string;
  patientId: string;
  incidentId: string;
  severity: string;
  businessStatus: string;
  overdue: boolean;
  authoredOn: string;
}

interface IncidentResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueString?: unknown;
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  bodySite?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; valueString?: unknown }>;
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `inc-${c.randomUUID()}`;
  return `inc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`incident: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`incident: ${action} 回應無效`);
  }
}

function isIncident(r: IncidentResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === INCIDENT_CODE_SYSTEM);
}

function codeFromComponent(r: IncidentResource, system: string): string | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === system && typeof c.code === 'string') return c.code;
    }
  }
  return null;
}

function inSet<T extends string>(value: string | null, set: readonly T[]): T | null {
  return value !== null && (set as readonly string[]).includes(value) ? (value as T) : null;
}

function toRow(r: IncidentResource): IncidentRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isIncident(r)) return null;
  const severity = typeof r.valueString === 'string' ? r.valueString : null;
  const bodySiteCode = (r.bodySite?.coding ?? []).find((c) => c.system === INCIDENT_BODYSITE_SYSTEM)?.code;
  return {
    id: r.id,
    incidentType: inSet(codeFromComponent(r, INCIDENT_TYPE_SYSTEM), INCIDENT_TYPES),
    severity: inSet(severity, INCIDENT_SEVERITIES),
    where: inSet(codeFromComponent(r, INCIDENT_LOCATION_SYSTEM), INCIDENT_LOCATIONS),
    bodySite: inSet(typeof bodySiteCode === 'string' ? bodySiteCode : null, INCIDENT_BODYSITES),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    narrative: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 法規事件單欄位→送出 body（只帶有值者；trim 文字）。 */
function regulatoryBody(reg: IncidentRegulatory | undefined): Record<string, unknown> {
  if (!reg) return {};
  const out: Record<string, unknown> = {};
  const put = (k: keyof IncidentRegulatory, v: string | undefined) => {
    if (typeof v === 'string' && v.trim() !== '') out[k] = v.trim();
  };
  put('accidentCategory', reg.accidentCategory);
  put('injurySeverity', reg.injurySeverity);
  put('assessorId', reg.assessorId);
  put('assessmentDate', reg.assessmentDate);
  put('followUp', reg.followUp);
  put('followUpDate', reg.followUpDate);
  put('rootCauseAnalysis', reg.rootCauseAnalysis);
  put('improvement', reg.improvement);
  put('supervisorId', reg.supervisorId);
  return out;
}

/** 建立一筆意外快報（後端白名單＋病人隔離＋自動建通知 Task＋readback）。失敗一律丟。 */
export async function createIncident(input: IncidentInput): Promise<IncidentRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('incident: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/incidents`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      incidentType: input.incidentType,
      severity: input.severity,
      ...(input.where ? { where: input.where } : {}),
      ...(input.bodySite ? { bodySite: input.bodySite } : {}),
      ...(input.narrative && input.narrative.trim() !== '' ? { narrative: input.narrative.trim() } : {}),
      ...(input.actionTaken && input.actionTaken.trim() !== '' ? { actionTaken: input.actionTaken.trim() } : {}),
      ...(input.occurredAt && input.occurredAt.trim() !== '' ? { effectiveDateTime: new Date(input.occurredAt).toISOString() } : {}),
      ...regulatoryBody(input.regulatory),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('incident: POST 回應無效');
  const row = toRow((result as { resource: IncidentResource }).resource);
  if (!row) throw new Error('incident: 回應非意外 Observation');
  return row;
}

/** 列個案意外紀錄。失敗一律丟。 */
export async function listIncidents(patientId: string): Promise<IncidentRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('incident: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/incidents/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: IncidentRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as IncidentResource);
    if (row) rows.push(row);
  }
  return rows;
}

/** 單位意外看板：列全機構意外（跨住民，附住民 id）。僅機構員工可用。失敗一律丟。 */
export async function listIncidentBoard(): Promise<IncidentBoardRow[]> {
  const res = await fetch(`${API_BASE}/incidents/board`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'board')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: IncidentBoardRow[] = [];
  for (const entry of entries) {
    const r = entry as IncidentResource;
    const row = toRow(r);
    const ref = r.subject?.reference;
    const patientId = typeof ref === 'string' && ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
    if (row) rows.push({ ...row, patientId });
  }
  return rows;
}

function taskRow(entry: unknown): IncidentTaskRow | null {
  const r = entry as {
    resourceType?: unknown; id?: unknown; overdue?: unknown; authoredOn?: unknown; description?: unknown;
    for?: { reference?: unknown }; focus?: { reference?: unknown };
    businessStatus?: { text?: unknown };
  };
  if (r?.resourceType !== 'Task' || typeof r.id !== 'string') return null;
  const forRef = r.for?.reference;
  const focusRef = r.focus?.reference;
  return {
    id: r.id,
    patientId: typeof forRef === 'string' && forRef.startsWith('Patient/') ? forRef.slice('Patient/'.length) : '',
    incidentId: typeof focusRef === 'string' && focusRef.startsWith('Observation/') ? focusRef.slice('Observation/'.length) : '',
    severity: typeof r.description === 'string' ? (r.description as string) : '',
    businessStatus: typeof r.businessStatus?.text === 'string' ? (r.businessStatus.text as string) : '',
    overdue: r.overdue === true,
    authoredOn: typeof r.authoredOn === 'string' ? (r.authoredOn as string) : '',
  };
}

/** 單位意外通知看板：列意外 Task（跨住民，附逾時升級旗標）。僅機構員工可用。失敗一律丟。 */
export async function listIncidentTaskBoard(overdueOnly = false): Promise<IncidentTaskRow[]> {
  const q = overdueOnly ? '?overdue=true' : '';
  const res = await fetch(`${API_BASE}/incidents/tasks/board${q}`, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
  const body = (await responseJson(res, 'taskBoard')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: IncidentTaskRow[] = [];
  for (const entry of entries) {
    const row = taskRow(entry);
    if (row) rows.push(row);
  }
  return rows;
}

/** 確認意外通知（awaiting-ack→acknowledged）。失敗一律丟。 */
export async function ackIncidentTask(taskId: string): Promise<void> {
  if (!/^[A-Za-z0-9\-.]{1,64}$/.test(taskId)) throw new Error('incident: Task 識別碼無效');
  const res = await fetch(`${API_BASE}/incidents/tasks/${encodeURIComponent(taskId)}/ack`, {
    method: 'POST', credentials: 'include', headers: { Accept: 'application/json' },
  });
  await responseJson(res, 'ack');
}
