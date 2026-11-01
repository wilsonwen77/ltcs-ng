import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

export const CAREGIVER_SUPPORT_TYPES = [
  'case-management', 'skills-training', 'home-guidance', 'respite-support',
  'support-group', 'counselling', 'temporary-relief', 'phone-care',
] as const;
export type CaregiverSupportType = (typeof CAREGIVER_SUPPORT_TYPES)[number];

export interface CaregiverSupportRow { id: string; supportType: CaregiverSupportType | null; recordedAt: string; note: string; }
interface ObservationResource { resourceType?: unknown; id?: unknown; effectiveDateTime?: unknown; valueCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> }; note?: Array<{ text?: unknown }>; }
const SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-caregiver-support';

function key() { return `cgs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
async function json(res: Response, action: string) { if (!res.ok) throw new Error(`caregiver-support: ${action} ${res.status}`); return res.json() as Promise<unknown>; }
function typeOf(r: ObservationResource): CaregiverSupportType | null { const c = r.valueCodeableConcept?.coding?.find((x) => x.system === SYSTEM && typeof x.code === 'string' && (CAREGIVER_SUPPORT_TYPES as readonly string[]).includes(x.code)); return c?.code as CaregiverSupportType | null ?? null; }
function rowOf(r: ObservationResource): CaregiverSupportRow | null { if (r.resourceType !== 'Observation' || typeof r.id !== 'string') return null; return { id: r.id, supportType: typeOf(r), recordedAt: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '', note: typeof r.note?.[0]?.text === 'string' ? r.note[0].text : '' }; }
export async function createCaregiverSupport(input: { patientId: string; relatedPersonId: string; supportType: CaregiverSupportType; note?: string }): Promise<CaregiverSupportRow> {
  if (!isOpaquePatientId(input.patientId) || !/^[A-Za-z0-9\-.]{1,64}$/.test(input.relatedPersonId)) throw new Error('caregiver-support: 識別碼無效');
  const res = await fetch(`${API_BASE}/caregiver-supports`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': key() }, body: JSON.stringify({ patientId: input.patientId, relatedPersonId: input.relatedPersonId, supportType: input.supportType, ...(input.note?.trim() ? { note: input.note.trim() } : {}) }) });
  const body = await json(res, 'POST'); const r = (body as { resource?: ObservationResource })?.resource; const row = r && rowOf(r); if (!row) throw new Error('caregiver-support: 回應無效'); return row;
}
export async function listCaregiverSupports(patientId: string): Promise<CaregiverSupportRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('caregiver-support: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/caregiver-supports/active?patientId=${encodeURIComponent(patientId)}`, { credentials: 'include', headers: { Accept: 'application/json' } }); const body = await json(res, 'GET'); const entries = Array.isArray((body as { entries?: unknown }).entries) ? (body as { entries: unknown[] }).entries : []; return entries.map((x) => rowOf(x as ObservationResource)).filter((x): x is CaregiverSupportRow => !!x);
}
