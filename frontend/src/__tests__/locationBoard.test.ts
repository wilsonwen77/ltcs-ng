import { afterEach, describe, expect, it, vi } from 'vitest';
import { listLocationBoard } from '../api/location';

const LOCATION_EVENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-location-event';
const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';
const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function flag(opts: {
  id: string; event: string; subject: string; severity?: string; floor?: string; zone?: string; start?: string;
}) {
  const ext: Array<{ url: string; valueString: string }> = [];
  if (opts.severity) ext.push({ url: FLAG_SEVERITY_EXT, valueString: opts.severity });
  const data: Record<string, string> = {};
  if (opts.floor) data.floor = opts.floor;
  if (opts.zone) data.zone = opts.zone;
  if (Object.keys(data).length) ext.push({ url: FLAG_DATA_EXT, valueString: JSON.stringify(data) });
  return {
    resourceType: 'Flag', id: opts.id, status: 'active',
    subject: { reference: opts.subject },
    period: { start: opts.start ?? '2026-10-30T00:00:00Z' },
    code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: opts.event }] },
    extension: ext,
  };
}

describe('location board api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listLocationBoard：解析住民/人員事件＋嚴重度＋樓層區域', async () => {
    const entries = [
      flag({ id: 'l-1', event: 'fall-suspected', subject: 'Patient/pat-A1', severity: 'critical', floor: '3F', zone: 'A 區' }),
      flag({ id: 'l-2', event: 'dispatch-available', subject: 'Practitioner/prac-A1', severity: 'info' }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/location-events\/board$/);
    expect(rows).toHaveLength(2);
    const resident = rows.find((r) => r.id === 'l-1');
    expect(resident).toMatchObject({ event: 'fall-suspected', severity: 'critical', subjectKind: 'patient', subjectId: 'pat-A1', floor: '3F', zone: 'A 區' });
    const staff = rows.find((r) => r.id === 'l-2');
    expect(staff).toMatchObject({ event: 'dispatch-available', severity: 'info', subjectKind: 'practitioner', subjectId: 'prac-A1' });
  });

  it('listLocationBoard：依嚴重度排序（critical 在前）', async () => {
    const entries = [
      flag({ id: 'info-1', event: 'dispatch-available', subject: 'Practitioner/prac-A1', severity: 'info' }),
      flag({ id: 'crit-1', event: 'sos', subject: 'Patient/pat-A1', severity: 'critical' }),
      flag({ id: 'warn-1', event: 'geofence-exit', subject: 'Patient/pat-A2', severity: 'warning' }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 3, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(rows.map((r) => r.id)).toEqual(['crit-1', 'warn-1', 'info-1']);
  });

  it('listLocationBoard：非定位碼/非 active 不入；壞 data 不致崩', async () => {
    const entries = [
      flag({ id: 'ok', event: 'sos', subject: 'Patient/pat-A1', severity: 'critical' }),
      { resourceType: 'Flag', id: 'other-code', status: 'active', subject: { reference: 'Patient/pat-A1' }, code: { coding: [{ system: 'other', code: 'x' }] }, extension: [] },
      { resourceType: 'Flag', id: 'inactive', status: 'inactive', subject: { reference: 'Patient/pat-A1' }, code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: 'sos' }] }, extension: [] },
      { resourceType: 'Flag', id: 'bad-data', status: 'active', subject: { reference: 'Patient/pat-A2' }, period: { start: '2026-10-30T00:00:00Z' }, code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: 'immobility-suspected' }] }, extension: [{ url: FLAG_DATA_EXT, valueString: '{not-json' }] },
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 4, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(rows.map((r) => r.id).sort()).toEqual(['bad-data', 'ok']);
    const badData = rows.find((r) => r.id === 'bad-data');
    expect(badData).toMatchObject({ floor: '', zone: '', severity: 'warning' });
  });

  it('board 403（patient 層）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'forbidden' }, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listLocationBoard()).rejects.toThrow();
  });
});
