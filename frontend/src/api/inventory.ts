import { API_BASE } from '../config';

const INVENTORY_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-inventory';
const EXT = {
  name: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-name',
  category: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-category',
  quantity: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-quantity',
  unit: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-unit',
  expiry: 'https://ltcs-ng.tw/fhir/StructureDefinition/inventory-expiry',
};

export const INVENTORY_CATEGORIES = ['medical-supply', 'linen', 'food', 'cleaning', 'other'] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

export interface InventoryInput {
  name: string;
  category: InventoryCategory;
  quantity: number;
  unit: string;
  expiry?: string;
}

export interface InventoryRow {
  id: string;
  name: string;
  category: InventoryCategory | null;
  quantity: number | null;
  unit: string;
  expiry: string;
}

interface BasicResource {
  resourceType?: unknown;
  id?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  extension?: Array<{ url?: unknown; valueString?: unknown; valueCode?: unknown; valueInteger?: unknown; valueDate?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `inv-${c.randomUUID()}`;
  return `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`inventory: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`inventory: ${action} 回應無效`);
  }
}

function isInventory(r: BasicResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === INVENTORY_CODE_SYSTEM);
}

function ext(r: BasicResource, url: string): { s?: string; i?: number } {
  for (const e of r.extension ?? []) {
    if (e.url === url) {
      return {
        s: typeof e.valueString === 'string' ? e.valueString : (typeof e.valueCode === 'string' ? e.valueCode : (typeof e.valueDate === 'string' ? e.valueDate : undefined)),
        i: typeof e.valueInteger === 'number' ? e.valueInteger : undefined,
      };
    }
  }
  return {};
}

function toRow(r: BasicResource): InventoryRow | null {
  if (r?.resourceType !== 'Basic' || typeof r.id !== 'string' || !isInventory(r)) return null;
  const cat = ext(r, EXT.category).s;
  return {
    id: r.id,
    name: ext(r, EXT.name).s ?? '',
    category: (INVENTORY_CATEGORIES as readonly string[]).includes(cat ?? '') ? (cat as InventoryCategory) : null,
    quantity: ext(r, EXT.quantity).i ?? null,
    unit: ext(r, EXT.unit).s ?? '',
    expiry: ext(r, EXT.expiry).s ?? '',
  };
}

/** 建立一筆庫存品項（後端類別白名單＋租戶隔離＋readback）。失敗一律丟。 */
export async function createInventory(input: InventoryInput): Promise<InventoryRow> {
  const res = await fetch(`${API_BASE}/inventory-items`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      name: input.name,
      category: input.category,
      quantity: input.quantity,
      unit: input.unit,
      ...(input.expiry && input.expiry.trim() !== '' ? { expiry: input.expiry.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('inventory: POST 回應無效');
  const row = toRow((result as { resource: BasicResource }).resource);
  if (!row) throw new Error('inventory: 回應非庫存 Basic');
  return row;
}

/** 列全租戶庫存品項（機構層）。失敗一律丟。 */
export async function listInventory(): Promise<InventoryRow[]> {
  const res = await fetch(`${API_BASE}/inventory-items`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: InventoryRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as BasicResource);
    if (row) rows.push(row);
  }
  return rows;
}
