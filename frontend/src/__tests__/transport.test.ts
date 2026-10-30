import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTransport,
  listTransportBoard,
  listTransportByPatient,
  TransportConflictError,
} from '../api/transport';

const PROFILE = 'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsTransportTrip';
const CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-transport';
const EXT = {
  direction: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-direction',
  scheduledTime: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-scheduled-time',
  fromText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-from',
  toText: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-to',
  vehicle: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-vehicle',
  driverId: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-driver',
  status: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-status',
  note: 'https://ltcs-ng.tw/fhir/StructureDefinition/transport-note',
};

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const trip = (opts: {
  id: string; patientId?: string; direction?: string; scheduledTime?: string;
  from?: string; to?: string; vehicle?: string; driverId?: string; status?: string; coded?: boolean;
}) => ({
  resourceType: 'Basic',
  id: opts.id,
  ...(opts.coded === false ? { meta: { profile: [] } } : { meta: { profile: [PROFILE] } }),
  code: opts.coded === false ? { coding: [] } : { coding: [{ system: CODE_SYSTEM, code: 'transport-trip' }] },
  subject: { reference: `Patient/${opts.patientId ?? 'pat-1'}` },
  extension: [
    { url: EXT.direction, valueCode: opts.direction ?? 'pickup' },
    { url: EXT.scheduledTime, valueDateTime: opts.scheduledTime ?? '2026-11-05T01:00:00Z' },
    { url: EXT.fromText, valueString: opts.from ?? '機構' },
    { url: EXT.toText, valueString: opts.to ?? '台大醫院' },
    { url: EXT.status, valueCode: opts.status ?? 'booked' },
    ...(opts.vehicle ? [{ url: EXT.vehicle, valueString: opts.vehicle }] : []),
    ...(opts.driverId ? [{ url: EXT.driverId, valueString: opts.driverId }] : []),
  ],
});

const validInput = {
  patientId: 'pat-1',
  direction: 'pickup' as const,
  scheduledTime: '2026-11-05T01:00:00Z',
  fromText: '機構',
  toText: '台大醫院',
  status: 'booked' as const,
};

describe('transport api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createTransport：POST 帶 Idempotency-Key(trip-)＋方向/時間/起訖/狀態/車輛/司機', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(
      jsonResponse({ created: true, resource: trip({ id: 't-1', vehicle: '復康巴士A', driverId: 'prac-1' }) }, 201),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createTransport({ ...validInput, vehicle: '復康巴士A', driverId: 'prac-1' });
    expect(r).toMatchObject({ id: 't-1', direction: 'pickup', status: 'booked', patientId: 'pat-1', fromText: '機構', toText: '台大醫院', vehicle: '復康巴士A', driverId: 'prac-1' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/transport-trips$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^trip-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({
      patientId: 'pat-1', direction: 'pickup', scheduledTime: validInput.scheduledTime, fromText: '機構', toText: '台大醫院', status: 'booked', vehicle: '復康巴士A', driverId: 'prac-1',
    });
  });

  it('createTransport：非法個案 id／空起訖 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createTransport({ ...validInput, patientId: '../x' })).rejects.toThrow();
    await expect(createTransport({ ...validInput, fromText: '  ' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createTransport：409 同鍵不同內容 → 擲 TransportConflictError', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      jsonResponse({ code: 'LTCS-TRANSPORT-409-IDEMPOTENCY-CONFLICT', message: '相同 Idempotency-Key 但內容不同' }, 409),
    );
    vi.stubGlobal('fetch', fetchSpy);
    await createTransport(validInput).catch((e) => {
      expect(e).toBeInstanceOf(TransportConflictError);
      expect((e as TransportConflictError).code).toBe('LTCS-TRANSPORT-409-IDEMPOTENCY-CONFLICT');
    });
    await expect(createTransport(validInput)).rejects.toBeInstanceOf(TransportConflictError);
  });

  it('createTransport：後端 400 → 擲一般 Error（非 Conflict）', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await createTransport(validInput).catch((e) => {
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(TransportConflictError);
    });
    await expect(createTransport(validInput)).rejects.toThrow();
  });

  it('listTransportBoard：解析接送排程；非 ltcs 碼不入', async () => {
    const entries = [
      trip({ id: 'b-1', direction: 'pickup' }),
      trip({ id: 'b-2', direction: 'dropoff', patientId: 'pat-2' }),
      trip({ id: 'no-code', coded: false }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 3, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listTransportBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/transport-trips\/board$/);
    expect(rows.map((r) => r.id).sort()).toEqual(['b-1', 'b-2']);
    expect(rows.find((r) => r.id === 'b-1')).toMatchObject({ direction: 'pickup', patientId: 'pat-1' });
  });

  it('listTransportBoard：403（patient 層）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'forbidden' }, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listTransportBoard()).rejects.toThrow();
  });

  it('listTransportByPatient：帶 patientId query＋映射列', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      patientId: 'pat-1', total: 1, entries: [trip({ id: 'p-1', direction: 'dropoff' })],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listTransportByPatient('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/transport-trips\/by-patient\?patientId=pat-1$/);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'p-1', direction: 'dropoff', patientId: 'pat-1' });
  });

  it('listTransportByPatient：非法 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listTransportByPatient('../x')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
