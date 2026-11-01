import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityOf, createServiceRecord, listServiceRecords } from '../api/serviceRecord';

const ACTIVITY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-service-activity';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const procedure = (id: string, act = 'bathing') => ({
  resourceType: 'Procedure', id, status: 'completed',
  code: { coding: [{ system: ACTIVITY_SYSTEM, code: act }] },
});

describe('serviceRecord api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createServiceRecord：POST 帶 Idempotency-Key＋activity，回傳落地 Procedure', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: procedure('pr-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createServiceRecord({ patientId: 'pat-1', activity: 'bathing', note: '協助洗澡' });
    expect(r.resourceType).toBe('Procedure');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/service-records$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^svc-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', activity: 'bathing', note: '協助洗澡' });
  });

  it('createServiceRecord：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createServiceRecord({ patientId: '../x', activity: 'bathing' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createServiceRecord：後端 400（白名單外）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'invalid activity' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createServiceRecord({ patientId: 'pat-1', activity: 'bathing' })).rejects.toThrow();
  });

  it('listServiceRecords：回 entries；activityOf 取類別', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [procedure('pr-2', 'feeding')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listServiceRecords('pat-1');
    expect(rows).toHaveLength(1);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/service-records\/active\?patientId=pat-1$/);
    expect(activityOf(rows[0])).toBe('feeding');
  });

  it('listServiceRecords：可帶活動過濾參數', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [procedure('pr-3')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    await listServiceRecords('pat-1', 'bathing');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/patientId=pat-1&activity=bathing$/);
  });
});
