import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

export type ImmunizationStatus = 'completed' | 'not-done';

export interface ImmunizationInput {
  patientId: string;
  vaccine: string;
  status?: ImmunizationStatus;
  lotNumber?: string;
  notDoneReason?: string;
}

export interface ImmunizationRow {
  id: string;
  vaccine: string;
  status: ImmunizationStatus;
  occurrenceDateTime: string;
  lotNumber: string;
  notDoneReason: string;
}

interface ImmunizationResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  occurrenceDateTime?: unknown;
  lotNumber?: unknown;
  vaccineCode?: { text?: unknown };
  statusReason?: { text?: unknown };
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `imm-${c.randomUUID()}`;
  return `imm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`immunization: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`immunization: ${action} 回應無效`);
  }
}

function toRow(r: ImmunizationResource): ImmunizationRow | null {
  if (r?.resourceType !== 'Immunization' || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    vaccine: typeof r.vaccineCode?.text === 'string' ? r.vaccineCode.text : '',
    status: r.status === 'not-done' ? 'not-done' : 'completed',
    occurrenceDateTime: typeof r.occurrenceDateTime === 'string' ? r.occurrenceDateTime : '',
    lotNumber: typeof r.lotNumber === 'string' ? r.lotNumber : '',
    notDoneReason: typeof r.statusReason?.text === 'string' ? r.statusReason.text : '',
  };
}

/** 建立一筆疫苗接種（後端狀態白名單＋not-done 必附原因＋病人隔離＋readback）。失敗一律丟。 */
export async function createImmunization(input: ImmunizationInput): Promise<ImmunizationRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('immunization: 個案識別碼無效');
  if (input.vaccine.trim() === '') throw new Error('immunization: 疫苗名稱必填');
  if (input.status === 'not-done' && (!input.notDoneReason || input.notDoneReason.trim() === '')) {
    throw new Error('immunization: 未接種須附原因');
  }
  const res = await fetch(`${API_BASE}/immunizations`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      vaccine: input.vaccine.trim(),
      ...(input.status ? { status: input.status } : {}),
      ...(input.lotNumber && input.lotNumber.trim() !== '' ? { lotNumber: input.lotNumber.trim() } : {}),
      ...(input.status === 'not-done' ? { notDoneReason: (input.notDoneReason as string).trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('immunization: POST 回應無效');
  const row = toRow((result as { resource: ImmunizationResource }).resource);
  if (!row) throw new Error('immunization: 回應非 Immunization');
  return row;
}

/** 列個案疫苗接種。失敗一律丟。 */
export async function listImmunizations(patientId: string): Promise<ImmunizationRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('immunization: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/immunizations/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: ImmunizationRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as ImmunizationResource);
    if (row) rows.push(row);
  }
  return rows;
}
