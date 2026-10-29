import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const LTC_BENEFIT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-benefit-code';

export const CHARGE_ITEM_STATUSES = ['planned', 'billable'] as const;
export type ChargeItemStatus = (typeof CHARGE_ITEM_STATUSES)[number];

export interface ChargeItemInput {
  patientId: string;
  benefitCode: string;
  description: string;
  quantity: number;
  status?: ChargeItemStatus;
  note?: string;
}

export interface ChargeItemRow {
  id: string;
  benefitCode: string;
  description: string;
  quantity: number | null;
  status: string;
  occurrenceDateTime: string;
}

interface ChargeItemResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  occurrenceDateTime?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }>; text?: unknown };
  quantity?: { value?: unknown };
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `chg-${c.randomUUID()}`;
  return `chg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`charge-item: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`charge-item: ${action} 回應無效`);
  }
}

function benefitCodeOf(code: ChargeItemResource['code']): string {
  for (const c of code?.coding ?? []) {
    if (c.system === LTC_BENEFIT_CODE_SYSTEM && typeof c.code === 'string') return c.code;
  }
  return '';
}

function toRow(r: ChargeItemResource): ChargeItemRow | null {
  if (r?.resourceType !== 'ChargeItem' || typeof r.id !== 'string') return null;
  return {
    id: r.id,
    benefitCode: benefitCodeOf(r.code),
    description: typeof r.code?.text === 'string' ? r.code.text : '',
    quantity: typeof r.quantity?.value === 'number' ? r.quantity.value : null,
    status: typeof r.status === 'string' ? r.status : '',
    occurrenceDateTime: typeof r.occurrenceDateTime === 'string' ? r.occurrenceDateTime : '',
  };
}

/**
 * 建立一筆可申報項目草稿（L 金流）。🔴 不含金額、不送申報；給付碼僅驗格式。失敗一律丟。
 */
export async function createChargeItem(input: ChargeItemInput): Promise<ChargeItemRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('charge-item: 個案識別碼無效');
  if (!/^[A-Za-z0-9]{1,16}$/.test(input.benefitCode.trim())) throw new Error('charge-item: 給付碼需英數 1–16');
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 999) {
    throw new Error('charge-item: 數量需正整數 1–999');
  }
  const res = await fetch(`${API_BASE}/charge-items`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      benefitCode: input.benefitCode.trim(),
      description: input.description.trim(),
      quantity: input.quantity,
      ...(input.status ? { status: input.status } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('charge-item: POST 回應無效');
  const row = toRow((result as { resource: ChargeItemResource }).resource);
  if (!row) throw new Error('charge-item: 回應非 ChargeItem');
  return row;
}

/** 列個案可申報項目草稿。失敗一律丟。 */
export async function listChargeItems(patientId: string): Promise<ChargeItemRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('charge-item: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/charge-items/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: ChargeItemRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as ChargeItemResource);
    if (row) rows.push(row);
  }
  return rows;
}
