import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDevice, listDevices } from '../api/device';

const DEVICE_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-assistive-device';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const device = (id: string, type: string, note?: string) => ({
  resourceType: 'DeviceUseStatement', id, status: 'active', recordedOn: '2026-10-30T06:00:00Z',
  device: { concept: { coding: [{ system: DEVICE_TYPE_SYSTEM, code: type }] } },
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('device api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createDevice：POST 帶 Idempotency-Key(dev-)＋類別', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: device('d-1', 'wheelchair') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createDevice({ patientId: 'pat-1', deviceType: 'wheelchair' });
    expect(r).toMatchObject({ id: 'd-1', deviceType: 'wheelchair' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/device-uses$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^dev-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', deviceType: 'wheelchair' });
  });

  it('createDevice：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createDevice({ patientId: '../x', deviceType: 'walker' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createDevice：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createDevice({ patientId: 'pat-1', deviceType: 'walker' })).rejects.toThrow();
  });

  it('listDevices：映射類別/備註', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [device('d-1', 'wheelchair', '電動'), device('d-2', 'nasogastric-tube')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listDevices('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/device-uses\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ deviceType: 'wheelchair', note: '電動' });
    expect(rows[1]).toMatchObject({ deviceType: 'nasogastric-tube' });
  });
});
