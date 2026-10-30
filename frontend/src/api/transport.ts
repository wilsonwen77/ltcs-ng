import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const TRANSPORT_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsTransportTrip';
const TRANSPORT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-transport';
const TRANSPORT_CODE = 'transport-trip';

const EXT = {
  direction: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-direction',
  scheduledTime: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-scheduled-time',
  fromText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-from',
  toText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-to',
  vehicle: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-vehicle',
  driverId: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-driver',
  status: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-status',
  note: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-note',
} as const;

/** 方向白名單（與後端 transport.contract TRANSPORT_DIRECTIONS 一致）。 */
export const TRANSPORT_DIRECTIONS = ['pickup', 'dropoff'] as const;
export type TransportDirection = (typeof TRANSPORT_DIRECTIONS)[number];

/** 接送狀態白名單（與後端 transport.contract TRANSPORT_STATUSES 一致）。 */
export const TRANSPORT_STATUSES = ['proposed', 'booked', 'enroute', 'completed', 'cancelled', 'noshow'] as const;
export type TransportStatus = (typeof TRANSPORT_STATUSES)[number];

/** 後端 409 衝突碼（同鍵不同內容）。供 UI 以白話提示。 */
export type TransportConflictCode = 'LTCS-TRANSPORT-409-IDEMPOTENCY-CONFLICT';

/** 接送建立衝突（409）：攜帶後端衝突碼，頁層據此顯示白話訊息。 */
export class TransportConflictError extends Error {
  readonly code: TransportConflictCode;
  constructor(code: TransportConflictCode, message: string) {
    super(message);
    this.name = 'TransportConflictError';
    this.code = code;
  }
}

export interface TransportInput {
  patientId: string;
  direction: TransportDirection;
  scheduledTime: string;
  fromText: string;
  toText: string;
  status: TransportStatus;
  vehicle?: string;
  driverId?: string;
  note?: string;
}

export interface TransportRow {
  id: string;
  patientId: string;
  direction: TransportDirection | null;
  scheduledTime: string;
  fromText: string;
  toText: string;
  vehicle: string;
  driverId: string;
  status: TransportStatus | null;
  note: string;
}

interface TransportResource {
  resourceType?: unknown;
  id?: unknown;
  meta?: { profile?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  subject?: { reference?: unknown };
  extension?: Array<{ url?: unknown; valueCode?: unknown; valueDateTime?: unknown; valueString?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `trip-${c.randomUUID()}`;
  return `trip-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isLtcsTransport(r: TransportResource): boolean {
  const profiles = r.meta?.profile;
  const profiled = Array.isArray(profiles) && profiles.includes(TRANSPORT_PROFILE);
  const coded = Array.isArray(r.code?.coding) && r.code!.coding!.some((c) => c.system === TRANSPORT_CODE_SYSTEM && c.code === TRANSPORT_CODE);
  return profiled && coded;
}

function extString(r: TransportResource, url: string, key: 'valueCode' | 'valueDateTime' | 'valueString'): string {
  for (const e of r.extension ?? []) {
    if (e.url === url && typeof e[key] === 'string') return e[key] as string;
  }
  return '';
}

function patientIdOf(r: TransportResource): string {
  const ref = typeof r.subject?.reference === 'string' ? r.subject.reference : '';
  return ref.startsWith('Patient/') ? ref.slice('Patient/'.length) : '';
}

function directionOf(r: TransportResource): TransportDirection | null {
  const v = extString(r, EXT.direction, 'valueCode');
  return (TRANSPORT_DIRECTIONS as readonly string[]).includes(v) ? (v as TransportDirection) : null;
}

function statusOf(r: TransportResource): TransportStatus | null {
  const v = extString(r, EXT.status, 'valueCode');
  return (TRANSPORT_STATUSES as readonly string[]).includes(v) ? (v as TransportStatus) : null;
}

function toRow(r: TransportResource): TransportRow | null {
  if (r?.resourceType !== 'Basic' || typeof r.id !== 'string' || !isLtcsTransport(r)) return null;
  return {
    id: r.id,
    patientId: patientIdOf(r),
    direction: directionOf(r),
    scheduledTime: extString(r, EXT.scheduledTime, 'valueDateTime'),
    fromText: extString(r, EXT.fromText, 'valueString'),
    toText: extString(r, EXT.toText, 'valueString'),
    vehicle: extString(r, EXT.vehicle, 'valueString'),
    driverId: extString(r, EXT.driverId, 'valueString'),
    status: statusOf(r),
    note: extString(r, EXT.note, 'valueString'),
  };
}

/** 從 409 回應萃取後端衝突碼（body `{ code }`）；非受控碼回 null。 */
async function conflictCodeOf(res: Response): Promise<TransportConflictCode | null> {
  try {
    const b = (await res.json()) as { code?: unknown };
    if (b?.code === 'LTCS-TRANSPORT-409-IDEMPOTENCY-CONFLICT') return b.code;
  } catch {
    /* 無法解析 body：退回一般失敗 */
  }
  return null;
}

/**
 * 建立一筆接送排程（FHIR Basic/LtcsTransportTrip）。後端方向/狀態白名單＋病人隔離
 * ＋Idempotency 重放＋readback。409 同鍵衝突擲 TransportConflictError；其餘失敗擲一般 Error。
 */
export async function createTransport(input: TransportInput): Promise<TransportRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('transport: 個案識別碼無效');
  if (input.fromText.trim() === '' || input.toText.trim() === '') throw new Error('transport: 起訖地點必填');
  const res = await fetch(`${API_BASE}/transport-trips`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      direction: input.direction,
      scheduledTime: input.scheduledTime,
      fromText: input.fromText.trim(),
      toText: input.toText.trim(),
      status: input.status,
      ...(input.vehicle && input.vehicle.trim() !== '' ? { vehicle: input.vehicle.trim() } : {}),
      ...(input.driverId && input.driverId.trim() !== '' ? { driverId: input.driverId.trim() } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  if (!res.ok) {
    if (res.status === 409) {
      const code = await conflictCodeOf(res);
      if (code) throw new TransportConflictError(code, `transport: ${code}`);
    }
    throw new Error(`transport: POST ${res.status}`);
  }
  let result: unknown;
  try {
    result = await res.json();
  } catch {
    throw new Error('transport: POST 回應無效');
  }
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('transport: POST 回應無效');
  const row = toRow((result as { resource: TransportResource }).resource);
  if (!row) throw new Error('transport: 回應非接送 Basic');
  return row;
}

async function listResponse(res: Response, action: string): Promise<TransportRow[]> {
  if (!res.ok) throw new Error(`transport: ${action} ${res.status}`);
  let body: { entries?: unknown };
  try {
    body = (await res.json()) as { entries?: unknown };
  } catch {
    throw new Error(`transport: ${action} 回應無效`);
  }
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: TransportRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as TransportResource);
    if (row) rows.push(row);
  }
  return rows;
}

/** 機構接送調度看板：列全租戶接送排程（跨住民）。僅機構員工可用。失敗一律丟。 */
export async function listTransportBoard(): Promise<TransportRow[]> {
  const res = await fetch(`${API_BASE}/transport-trips/board`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  return listResponse(res, 'board');
}

/** 列個案接送排程（唯讀；嚴格只回本病人）。失敗一律丟。 */
export async function listTransportByPatient(patientId: string): Promise<TransportRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('transport: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/transport-trips/by-patient?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  return listResponse(res, 'by-patient');
}
