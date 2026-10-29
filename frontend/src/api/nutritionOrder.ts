import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const DIET_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-diet-type';

export const DIET_TYPES = [
  'regular', 'diabetic', 'soft', 'minced', 'pureed', 'liquid', 'low-salt', 'low-fat', 'renal', 'tube-feeding',
] as const;
export type DietType = (typeof DIET_TYPES)[number];

export interface NutritionOrderInput {
  patientId: string;
  dietType: DietType;
  note?: string;
}

export interface NutritionRow {
  id: string;
  dietType: DietType | null;
  note: string;
  dateTime: string;
}

interface NutritionOrderResource {
  resourceType?: unknown;
  id?: unknown;
  dateTime?: unknown;
  oralDiet?: { type?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }> };
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `nut-${c.randomUUID()}`;
  return `nut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`nutrition-order: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`nutrition-order: ${action} 回應無效`);
  }
}

export function dietTypeOf(r: NutritionOrderResource): DietType | null {
  for (const tp of r.oralDiet?.type ?? []) {
    for (const c of tp.coding ?? []) {
      if (c.system === DIET_TYPE_SYSTEM && typeof c.code === 'string' && (DIET_TYPES as readonly string[]).includes(c.code)) {
        return c.code as DietType;
      }
    }
  }
  return null;
}

/** 建立一筆飲食醫囑（後端餐型白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createNutritionOrder(input: NutritionOrderInput): Promise<NutritionRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('nutrition-order: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/nutrition-orders`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      dietType: input.dietType,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('nutrition-order: POST 回應無效');
  const r = (result as { resource: NutritionOrderResource }).resource;
  if (r?.resourceType !== 'NutritionOrder' || typeof r.id !== 'string') throw new Error('nutrition-order: 回應非 NutritionOrder');
  return { id: r.id, dietType: dietTypeOf(r), note: '', dateTime: typeof r.dateTime === 'string' ? r.dateTime : '' };
}

/** 列個案飲食醫囑。失敗一律丟。 */
export async function listNutritionOrders(patientId: string): Promise<NutritionRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('nutrition-order: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/nutrition-orders/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: NutritionRow[] = [];
  for (const entry of entries) {
    const r = entry as NutritionOrderResource;
    if (r?.resourceType !== 'NutritionOrder' || typeof r.id !== 'string') continue;
    rows.push({
      id: r.id,
      dietType: dietTypeOf(r),
      note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
      dateTime: typeof r.dateTime === 'string' ? r.dateTime : '',
    });
  }
  return rows;
}
