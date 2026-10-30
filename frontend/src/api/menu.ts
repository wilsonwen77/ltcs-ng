import { API_BASE } from '../config';

const MENU_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-menu';
const EXT = {
  date: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-date',
  meal: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-meal',
  dish: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-dish',
  dietType: 'https://ltcs-ng.tw/fhir/StructureDefinition/menu-diet-type',
};

export const MENU_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MenuMeal = (typeof MENU_MEALS)[number];
export const MENU_DIET_TYPES = ['regular', 'diabetic', 'soft', 'minced', 'pureed', 'liquid', 'low-salt', 'low-fat', 'renal'] as const;
export type MenuDietType = (typeof MENU_DIET_TYPES)[number];

export interface MenuInput {
  date: string;
  meal: MenuMeal;
  dish: string;
  dietType: MenuDietType;
}

export interface MenuRow {
  id: string;
  date: string;
  meal: MenuMeal | null;
  dish: string;
  dietType: MenuDietType | null;
}

interface BasicResource {
  resourceType?: unknown;
  id?: unknown;
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  extension?: Array<{ url?: unknown; valueString?: unknown; valueCode?: unknown; valueDate?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `menu-${c.randomUUID()}`;
  return `menu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`menu: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`menu: ${action} 回應無效`);
  }
}

function isMenu(r: BasicResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === MENU_CODE_SYSTEM);
}

function extStr(r: BasicResource, url: string): string | undefined {
  for (const e of r.extension ?? []) {
    if (e.url === url) {
      if (typeof e.valueString === 'string') return e.valueString;
      if (typeof e.valueCode === 'string') return e.valueCode;
      if (typeof e.valueDate === 'string') return e.valueDate;
    }
  }
  return undefined;
}

function toRow(r: BasicResource): MenuRow | null {
  if (r?.resourceType !== 'Basic' || typeof r.id !== 'string' || !isMenu(r)) return null;
  const meal = extStr(r, EXT.meal);
  const diet = extStr(r, EXT.dietType);
  return {
    id: r.id,
    date: extStr(r, EXT.date) ?? '',
    meal: (MENU_MEALS as readonly string[]).includes(meal ?? '') ? (meal as MenuMeal) : null,
    dish: extStr(r, EXT.dish) ?? '',
    dietType: (MENU_DIET_TYPES as readonly string[]).includes(diet ?? '') ? (diet as MenuDietType) : null,
  };
}

/** 建立一筆菜單（後端白名單＋租戶隔離＋readback）。失敗一律丟。 */
export async function createMenu(input: MenuInput): Promise<MenuRow> {
  const res = await fetch(`${API_BASE}/menu-items`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({ date: input.date, meal: input.meal, dish: input.dish, dietType: input.dietType }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('menu: POST 回應無效');
  const row = toRow((result as { resource: BasicResource }).resource);
  if (!row) throw new Error('menu: 回應非菜單 Basic');
  return row;
}

/** 列全租戶菜單（機構層）。失敗一律丟。 */
export async function listMenu(): Promise<MenuRow[]> {
  const res = await fetch(`${API_BASE}/menu-items`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: MenuRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as BasicResource);
    if (row) rows.push(row);
  }
  return rows;
}
