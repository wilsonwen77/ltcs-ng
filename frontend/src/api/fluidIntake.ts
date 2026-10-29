import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const FLUID_INTAKE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-intake';
const FLUID_ROUTE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-route';

export const FLUID_ROUTES = ['oral', 'tube', 'iv'] as const;
export type FluidRoute = (typeof FLUID_ROUTES)[number];
export const FLUID_VOLUME_MAX_ML = 2000;

export interface FluidIntakeInput {
  patientId: string;
  volumeMl: number;
  route: FluidRoute;
  note?: string;
}

export interface FluidIntakeRow {
  id: string;
  volumeMl: number | null;
  route: FluidRoute | null;
  effectiveDateTime: string;
  note: string;
}

interface FluidIntakeResource {
  resourceType?: unknown;
  id?: unknown;
  effectiveDateTime?: unknown;
  valueQuantity?: { value?: unknown };
  subject?: { reference?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  component?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> } }>;
  note?: Array<{ text?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `fin-${c.randomUUID()}`;
  return `fin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`fluid-intake: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`fluid-intake: ${action} 回應無效`);
  }
}

function isFluidIntake(r: FluidIntakeResource): boolean {
  return (r.code?.coding ?? []).some((c) => c.system === FLUID_INTAKE_CODE_SYSTEM);
}

function routeOf(r: FluidIntakeResource): FluidRoute | null {
  for (const comp of r.component ?? []) {
    for (const c of comp.code?.coding ?? []) {
      if (c.system === FLUID_ROUTE_SYSTEM && typeof c.code === 'string' && (FLUID_ROUTES as readonly string[]).includes(c.code)) {
        return c.code as FluidRoute;
      }
    }
  }
  return null;
}

function toRow(r: FluidIntakeResource): FluidIntakeRow | null {
  if (r?.resourceType !== 'Observation' || typeof r.id !== 'string' || !isFluidIntake(r)) return null;
  const v = r.valueQuantity?.value;
  return {
    id: r.id,
    volumeMl: typeof v === 'number' ? v : null,
    route: routeOf(r),
    effectiveDateTime: typeof r.effectiveDateTime === 'string' ? r.effectiveDateTime : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}

/** 建立一筆水分攝取紀錄（後端數量範圍/途徑白名單＋病人隔離＋readback）。失敗一律丟。 */
export async function createFluidIntake(input: FluidIntakeInput): Promise<FluidIntakeRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('fluid-intake: 個案識別碼無效');
  if (!Number.isInteger(input.volumeMl) || input.volumeMl < 1 || input.volumeMl > FLUID_VOLUME_MAX_ML) {
    throw new Error('fluid-intake: 攝取量須為整數 1–2000 毫升');
  }
  const res = await fetch(`${API_BASE}/fluid-intakes`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      volumeMl: input.volumeMl,
      route: input.route,
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('fluid-intake: POST 回應無效');
  const row = toRow((result as { resource: FluidIntakeResource }).resource);
  if (!row) throw new Error('fluid-intake: 回應非水分 Observation');
  return row;
}

/** 列個案水分攝取紀錄。失敗一律丟。 */
export async function listFluidIntakes(patientId: string): Promise<FluidIntakeRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('fluid-intake: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/fluid-intakes/active?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: FluidIntakeRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as FluidIntakeResource);
    if (row) rows.push(row);
  }
  return rows;
}

/** 彙總今日（或傳入清單）總攝取量毫升。供日攝取不足快速檢視。 */
export function sumVolume(rows: FluidIntakeRow[]): number {
  return rows.reduce((acc, r) => acc + (r.volumeMl ?? 0), 0);
}
