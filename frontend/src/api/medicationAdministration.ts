import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';
import { NHI_SYSTEM } from './medication';

export type AdministrationStatus = 'completed' | 'not-done';

/** 由開藥醫囑萃取出床邊給藥所需「五對」綁定資訊。 */
export interface ActiveOrder {
  requestId: string;
  nhiCode: string;
  drugDisplay: string;
  dosageText: string;
}

export interface AdministerInput {
  patientId: string;
  order: ActiveOrder;
  status: AdministrationStatus;
  notGivenReason?: string;
  dose?: string;
  route?: string;
}

interface MedicationRequestResource {
  resourceType?: unknown;
  id?: unknown;
  medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown; display?: unknown }> };
  dosageInstruction?: Array<{ text?: unknown }>;
}

/** 一筆已登記的給藥紀錄（供「給藥紀錄一覽」回看）。 */
export interface AdministrationRow {
  id: string;
  nhiCode: string;
  status: AdministrationStatus;
  effectiveDateTime: string;
  dose: string;
  route: string;
  notGivenReason: string;
}

interface MedicationAdministrationResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  effectiveDateTime?: unknown;
  medicationCodeableConcept?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  dosage?: { text?: unknown; route?: { text?: unknown } };
  statusReason?: Array<{ text?: unknown }>;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`administration: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`administration: ${action} 回應無效`);
  }
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `adm-${c.randomUUID()}`;
  return `adm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 列個案 active 開藥醫囑，萃取五對綁定（id＋健保碼＋藥名＋用法）。只收結構完整者。 */
export async function listActiveOrders(patientId: string): Promise<ActiveOrder[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('administration: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/medication/requests/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'orders GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const orders: ActiveOrder[] = [];
  for (const entry of entries) {
    const r = entry as MedicationRequestResource;
    if (r?.resourceType !== 'MedicationRequest' || typeof r.id !== 'string') continue;
    const coding = (r.medicationCodeableConcept?.coding ?? []).find(
      (c) => c.system === NHI_SYSTEM && typeof c.code === 'string' && c.code.trim() !== '',
    );
    if (!coding) continue;
    orders.push({
      requestId: r.id,
      nhiCode: String(coding.code),
      drugDisplay: typeof coding.display === 'string' ? coding.display : String(coding.code),
      dosageText: typeof r.dosageInstruction?.[0]?.text === 'string' ? (r.dosageInstruction[0].text as string) : '',
    });
  }
  return orders;
}

/** 列個案已登記的給藥紀錄（唯讀，最新在前）。只收結構完整的 MedicationAdministration。 */
export async function listAdministrations(patientId: string): Promise<AdministrationRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('administration: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/medication/administrations/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'administrations GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: AdministrationRow[] = [];
  for (const entry of entries) {
    const r = entry as MedicationAdministrationResource;
    if (r?.resourceType !== 'MedicationAdministration' || typeof r.id !== 'string') continue;
    if (r.status !== 'completed' && r.status !== 'not-done') continue;
    const coding = (r.medicationCodeableConcept?.coding ?? []).find(
      (c) => c.system === NHI_SYSTEM && typeof c.code === 'string' && c.code.trim() !== '',
    );
    rows.push({
      id: r.id,
      nhiCode: coding ? String(coding.code) : '',
      status: r.status,
      effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
      dose: typeof r.dosage?.text === 'string' ? r.dosage.text : '',
      route: typeof r.dosage?.route?.text === 'string' ? (r.dosage.route.text as string) : '',
      notGivenReason: typeof r.statusReason?.[0]?.text === 'string' ? (r.statusReason[0].text as string) : '',
    });
  }
  return rows;
}

/**
 * 送出一筆給藥（eMAR）。健保碼與病人取自所選醫囑（五對「對藥/對人」由建構保證），後端仍會伺服器端再驗。
 * 失敗一律丟。
 */
export async function administer(input: AdministerInput): Promise<{ id: string; status: AdministrationStatus }> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('administration: 個案識別碼無效');
  if (input.status === 'not-done' && (!input.notGivenReason || input.notGivenReason.trim() === '')) {
    throw new Error('administration: 未給藥須附原因');
  }
  const res = await fetch(`${API_BASE}/medication/administrations`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      medicationRequestId: input.order.requestId,
      nhiCode: input.order.nhiCode,
      status: input.status,
      ...(input.status === 'not-done' ? { notGivenReason: (input.notGivenReason as string).trim() } : {}),
      ...(input.dose && input.dose.trim() !== '' ? { dose: input.dose.trim() } : {}),
      ...(input.route && input.route.trim() !== '' ? { route: input.route.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('administration: POST 回應無效');
  const resource = (result as { resource: { resourceType?: unknown; id?: unknown; status?: unknown } }).resource;
  if (resource?.resourceType !== 'MedicationAdministration' || typeof resource.id !== 'string') {
    throw new Error('administration: 回應非 MedicationAdministration');
  }
  return { id: resource.id, status: resource.status as AdministrationStatus };
}
