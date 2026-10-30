import { API_BASE } from '../config';
import { isOpaquePatientId } from './fhir';

const APPOINTMENT_PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAppointment';
const APPOINTMENT_SERVICE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-appointment-service';

/** 預約狀態白名單（與後端 appointment.contract APPOINTMENT_STATUSES 一致）。 */
export const APPOINTMENT_STATUSES = ['proposed', 'booked', 'arrived', 'fulfilled', 'cancelled', 'noshow'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** 服務類型白名單（與後端 appointment.contract APPOINTMENT_SERVICES 一致）。 */
export const APPOINTMENT_SERVICES = ['bathing', 'meal-assist', 'medication', 'rehab', 'escort', 'housekeeping', 'other'] as const;
export type AppointmentService = (typeof APPOINTMENT_SERVICES)[number];

/** 後端 409 衝突碼（時段衝突／同鍵不同內容）。供 UI 以白話提示。 */
export type AppointmentConflictCode = 'LTCS-APPT-409-TIME-CONFLICT' | 'LTCS-APPT-409-IDEMPOTENCY-CONFLICT';

/** 預約建立衝突（409）：攜帶後端衝突碼，頁層據此顯示白話訊息。 */
export class AppointmentConflictError extends Error {
  readonly code: AppointmentConflictCode;
  constructor(code: AppointmentConflictCode, message: string) {
    super(message);
    this.name = 'AppointmentConflictError';
    this.code = code;
  }
}

export interface AppointmentInput {
  patientId: string;
  practitionerId: string;
  start: string;
  end: string;
  status: AppointmentStatus;
  service?: AppointmentService;
  note?: string;
}

export interface AppointmentRow {
  id: string;
  status: AppointmentStatus | null;
  service: AppointmentService | null;
  start: string;
  end: string;
  patientId: string;
  practitionerId: string;
  note: string;
}

interface AppointmentResource {
  resourceType?: unknown;
  id?: unknown;
  meta?: { profile?: unknown };
  status?: unknown;
  serviceType?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
  start?: unknown;
  end?: unknown;
  participant?: Array<{ actor?: { reference?: unknown } }>;
  comment?: unknown;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `appt-${c.randomUUID()}`;
  return `appt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isLtcsAppointment(r: AppointmentResource): boolean {
  const profiles = r.meta?.profile;
  return Array.isArray(profiles) && profiles.includes(APPOINTMENT_PROFILE);
}

function statusOf(r: AppointmentResource): AppointmentStatus | null {
  return typeof r.status === 'string' && (APPOINTMENT_STATUSES as readonly string[]).includes(r.status)
    ? (r.status as AppointmentStatus)
    : null;
}

function serviceOf(r: AppointmentResource): AppointmentService | null {
  for (const st of r.serviceType ?? []) {
    for (const c of st.coding ?? []) {
      if (c.system === APPOINTMENT_SERVICE_SYSTEM && typeof c.code === 'string' && (APPOINTMENT_SERVICES as readonly string[]).includes(c.code)) {
        return c.code as AppointmentService;
      }
    }
  }
  return null;
}

function actorId(r: AppointmentResource, prefix: 'Patient/' | 'Practitioner/'): string {
  for (const p of r.participant ?? []) {
    const ref = typeof p.actor?.reference === 'string' ? p.actor.reference : '';
    if (ref.startsWith(prefix)) return ref.slice(prefix.length);
  }
  return '';
}

function toRow(r: AppointmentResource): AppointmentRow | null {
  if (r?.resourceType !== 'Appointment' || typeof r.id !== 'string' || !isLtcsAppointment(r)) return null;
  return {
    id: r.id,
    status: statusOf(r),
    service: serviceOf(r),
    start: typeof r.start === 'string' ? r.start : '',
    end: typeof r.end === 'string' ? r.end : '',
    patientId: actorId(r, 'Patient/'),
    practitionerId: actorId(r, 'Practitioner/'),
    note: typeof r.comment === 'string' ? r.comment : '',
  };
}

/** 從 409 回應萃取後端衝突碼（body `{ code }`）；非受控碼回 null。 */
async function conflictCodeOf(res: Response): Promise<AppointmentConflictCode | null> {
  try {
    const body = (await res.json()) as { code?: unknown };
    const code = body?.code;
    if (code === 'LTCS-APPT-409-TIME-CONFLICT' || code === 'LTCS-APPT-409-IDEMPOTENCY-CONFLICT') return code;
  } catch {
    /* 無法解析 body：退回一般失敗 */
  }
  return null;
}

/**
 * 建立一筆服務預約（FHIR Appointment）。後端狀態白名單＋病人隔離＋時段衝突硬擋＋Idempotency 重放＋readback。
 * 409 衝突（時段衝突／同鍵不同內容）擲 AppointmentConflictError；其餘失敗擲一般 Error。
 */
export async function createAppointment(input: AppointmentInput): Promise<AppointmentRow> {
  if (!isOpaquePatientId(input.patientId)) throw new Error('appointment: 個案識別碼無效');
  if (input.practitionerId.trim() === '') throw new Error('appointment: 照服員識別碼無效');
  const res = await fetch(`${API_BASE}/appointments`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      patientId: input.patientId,
      practitionerId: input.practitionerId.trim(),
      start: input.start,
      end: input.end,
      status: input.status,
      ...(input.service ? { service: input.service } : {}),
      ...(input.note && input.note.trim() !== '' ? { note: input.note.trim() } : {}),
    }),
  });
  if (!res.ok) {
    if (res.status === 409) {
      const code = await conflictCodeOf(res);
      if (code) throw new AppointmentConflictError(code, `appointment: ${code}`);
    }
    throw new Error(`appointment: POST ${res.status}`);
  }
  let result: unknown;
  try {
    result = await res.json();
  } catch {
    throw new Error('appointment: POST 回應無效');
  }
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('appointment: POST 回應無效');
  const row = toRow((result as { resource: AppointmentResource }).resource);
  if (!row) throw new Error('appointment: 回應非預約 Appointment');
  return row;
}

async function listResponse(res: Response, action: string): Promise<AppointmentRow[]> {
  if (!res.ok) throw new Error(`appointment: ${action} ${res.status}`);
  let body: { entries?: unknown };
  try {
    body = (await res.json()) as { entries?: unknown };
  } catch {
    throw new Error(`appointment: ${action} 回應無效`);
  }
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const rows: AppointmentRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as AppointmentResource);
    if (row) rows.push(row);
  }
  return rows;
}

/** 機構排班看板：列全租戶生效預約（跨住民）。僅機構員工可用。失敗一律丟。 */
export async function listAppointmentBoard(): Promise<AppointmentRow[]> {
  const res = await fetch(`${API_BASE}/appointments/board`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  return listResponse(res, 'board');
}

/** 列個案預約（唯讀；嚴格只回本病人預約）。失敗一律丟。 */
export async function listAppointmentsByPatient(patientId: string): Promise<AppointmentRow[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('appointment: 個案識別碼無效');
  const res = await fetch(`${API_BASE}/appointments/by-patient?patientId=${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  return listResponse(res, 'by-patient');
}
