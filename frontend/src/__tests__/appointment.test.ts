import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppointment,
  listAppointmentBoard,
  listAppointmentsByPatient,
  AppointmentConflictError,
} from '../api/appointment';

const PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAppointment';
const SERVICE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-appointment-service';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const appt = (opts: {
  id: string; status?: string; service?: string; start?: string; end?: string;
  patientId?: string; practitionerId?: string; note?: string; profiled?: boolean;
}) => ({
  resourceType: 'Appointment',
  id: opts.id,
  ...(opts.profiled === false ? {} : { meta: { profile: [PROFILE] } }),
  status: opts.status ?? 'booked',
  ...(opts.service ? { serviceType: [{ coding: [{ system: SERVICE_SYSTEM, code: opts.service }] }] } : {}),
  start: opts.start ?? '2026-11-01T01:00:00Z',
  end: opts.end ?? '2026-11-01T02:00:00Z',
  participant: [
    { actor: { reference: `Patient/${opts.patientId ?? 'pat-1'}` } },
    { actor: { reference: `Practitioner/${opts.practitionerId ?? 'prac-1'}` } },
  ],
  ...(opts.note ? { comment: opts.note } : {}),
});

const validInput = {
  patientId: 'pat-1',
  practitionerId: 'prac-1',
  start: '2026-11-01T01:00:00Z',
  end: '2026-11-01T02:00:00Z',
  status: 'booked' as const,
};

describe('appointment api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createAppointment：POST 帶 Idempotency-Key(appt-)＋住民/照服員/時段/狀態/服務', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      jsonResponse({ created: true, resource: appt({ id: 'a-1', service: 'bathing', note: '首次沐浴' }) }, 201),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createAppointment({ ...validInput, service: 'bathing', note: '首次沐浴' });
    expect(r).toMatchObject({ id: 'a-1', status: 'booked', service: 'bathing', patientId: 'pat-1', practitionerId: 'prac-1', note: '首次沐浴' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/appointments$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^appt-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({
      patientId: 'pat-1', practitionerId: 'prac-1', start: validInput.start, end: validInput.end, status: 'booked', service: 'bathing',
    });
  });

  it('createAppointment：非法個案 id／空照服員 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAppointment({ ...validInput, patientId: '../x' })).rejects.toThrow();
    await expect(createAppointment({ ...validInput, practitionerId: '  ' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createAppointment：409 時段衝突 → 擲 AppointmentConflictError(code=TIME-CONFLICT)', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      jsonResponse({ code: 'LTCS-APPT-409-TIME-CONFLICT', message: '照服員該時段已有預約' }, 409),
    );
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAppointment(validInput)).rejects.toBeInstanceOf(AppointmentConflictError);
    const fetchSpy2 = vi.fn().mockResolvedValueOnce(
      jsonResponse({ code: 'LTCS-APPT-409-TIME-CONFLICT', message: 'x' }, 409),
    );
    vi.stubGlobal('fetch', fetchSpy2);
    await createAppointment(validInput).catch((e) => {
      expect(e).toBeInstanceOf(AppointmentConflictError);
      expect((e as AppointmentConflictError).code).toBe('LTCS-APPT-409-TIME-CONFLICT');
    });
  });

  it('createAppointment：409 同鍵不同內容 → 擲 AppointmentConflictError(code=IDEMPOTENCY-CONFLICT)', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      jsonResponse({ code: 'LTCS-APPT-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' }, 409),
    );
    vi.stubGlobal('fetch', fetchSpy);
    await createAppointment(validInput).catch((e) => {
      expect(e).toBeInstanceOf(AppointmentConflictError);
      expect((e as AppointmentConflictError).code).toBe('LTCS-APPT-409-IDEMPOTENCY-CONFLICT');
    });
  });

  it('createAppointment：後端 400 → 擲一般 Error（非 Conflict）', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await createAppointment(validInput).catch((e) => {
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(AppointmentConflictError);
    });
    await expect(createAppointment(validInput)).rejects.toThrow();
  });

  it('listAppointmentBoard：解析生效預約；非 ltcs profile 不入', async () => {
    const entries = [
      appt({ id: 'b-1', status: 'booked', service: 'rehab' }),
      appt({ id: 'b-2', status: 'proposed', patientId: 'pat-2', practitionerId: 'prac-2' }),
      appt({ id: 'no-profile', profiled: false }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 3, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAppointmentBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/appointments\/board$/);
    expect(rows.map((r) => r.id).sort()).toEqual(['b-1', 'b-2']);
    expect(rows.find((r) => r.id === 'b-1')).toMatchObject({ status: 'booked', service: 'rehab', patientId: 'pat-1', practitionerId: 'prac-1' });
  });

  it('listAppointmentBoard：403（patient 層）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'forbidden' }, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listAppointmentBoard()).rejects.toThrow();
  });

  it('listAppointmentsByPatient：帶 patientId query＋映射列', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      patientId: 'pat-1', total: 1, entries: [appt({ id: 'p-1', service: 'escort' })],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAppointmentsByPatient('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/appointments\/by-patient\?patientId=pat-1$/);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'p-1', service: 'escort', practitionerId: 'prac-1' });
  });

  it('listAppointmentsByPatient：非法 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listAppointmentsByPatient('../x')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
