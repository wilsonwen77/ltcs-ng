import { afterEach, describe, expect, it, vi } from 'vitest';
import { administer, listActiveOrders, listAdministrations } from '../api/medicationAdministration';

const NHI_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const order = (id: string, code = 'A000001000', display = '降血壓藥', dose = '每日一次') => ({
  resourceType: 'MedicationRequest',
  id,
  medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code, display }] },
  dosageInstruction: [{ text: dose }],
});
const administration = (id: string, status = 'completed') => ({
  resourceType: 'MedicationAdministration',
  id,
  status,
});

describe('medicationAdministration api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listActiveOrders：萃取五對綁定（id＋健保碼＋藥名＋用法）', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ total: 1, entries: [order('mr-1')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listActiveOrders('pat-1');
    expect(rows).toHaveLength(1);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/medication\/requests\/active\?patientId=pat-1$/);
    expect(rows[0]).toMatchObject({ requestId: 'mr-1', nhiCode: 'A000001000', drugDisplay: '降血壓藥', dosageText: '每日一次' });
  });

  it('listActiveOrders：非 NHI 編碼的醫囑被濾除', async () => {
    const bad = { resourceType: 'MedicationRequest', id: 'mr-x', medicationCodeableConcept: { coding: [{ system: 'other', code: 'X' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [bad] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listActiveOrders('pat-1');
    expect(rows).toHaveLength(0);
  });

  it('listActiveOrders：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listActiveOrders('../x')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('administer 已給：POST 帶 Idempotency-Key(adm-)＋健保碼＋醫囑 ref，回傳落地', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: administration('adm-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await administer({
      patientId: 'pat-1',
      order: { requestId: 'mr-1', nhiCode: 'A000001000', drugDisplay: '降血壓藥', dosageText: '每日一次' },
      status: 'completed',
      dose: '1 顆',
      route: '口服',
    });
    expect(r).toEqual({ id: 'adm-1', status: 'completed' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/medication\/administrations$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^adm-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({
      patientId: 'pat-1',
      medicationRequestId: 'mr-1',
      nhiCode: 'A000001000',
      status: 'completed',
      dose: '1 顆',
      route: '口服',
    });
  });

  it('administer 未給：缺原因 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(
      administer({
        patientId: 'pat-1',
        order: { requestId: 'mr-1', nhiCode: 'A000001000', drugDisplay: '降血壓藥', dosageText: '' },
        status: 'not-done',
      }),
    ).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('administer 未給：帶原因 → 送出 notGivenReason', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: administration('adm-2', 'not-done') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await administer({
      patientId: 'pat-1',
      order: { requestId: 'mr-1', nhiCode: 'A000001000', drugDisplay: '降血壓藥', dosageText: '' },
      status: 'not-done',
      notGivenReason: '個案拒服',
    });
    expect(r.status).toBe('not-done');
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ status: 'not-done', notGivenReason: '個案拒服' });
  });

  it('listAdministrations：映射狀態/劑量/途徑/未給原因，最新在前原序保留', async () => {
    const given = {
      resourceType: 'MedicationAdministration', id: 'adm-1', status: 'completed',
      effectiveDateTime: '2026-10-28T06:00:00Z',
      medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: 'A000001000' }] },
      dosage: { text: '1 顆', route: { text: '口服' } },
    };
    const notDone = {
      resourceType: 'MedicationAdministration', id: 'adm-2', status: 'not-done',
      effectiveDateTime: '2026-10-28T05:00:00Z',
      medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: 'A000002000' }] },
      statusReason: [{ text: '個案拒服' }],
    };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries: [given, notDone] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAdministrations('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/medication\/administrations\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'adm-1', status: 'completed', nhiCode: 'A000001000', dose: '1 顆', route: '口服' });
    expect(rows[1]).toMatchObject({ id: 'adm-2', status: 'not-done', nhiCode: 'A000002000', notGivenReason: '個案拒服' });
  });

  it('listAdministrations：非 MedicationAdministration 或壞狀態被濾除', async () => {
    const bad1 = { resourceType: 'Procedure', id: 'x1', status: 'completed' };
    const bad2 = { resourceType: 'MedicationAdministration', id: 'x2', status: 'in-progress' };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries: [bad1, bad2] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAdministrations('pat-1');
    expect(rows).toHaveLength(0);
  });

  it('listAdministrations：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listAdministrations('../x')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('administer：後端 400（五對不符）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'drug mismatch' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(
      administer({
        patientId: 'pat-1',
        order: { requestId: 'mr-1', nhiCode: 'A000001000', drugDisplay: '降血壓藥', dosageText: '' },
        status: 'completed',
      }),
    ).rejects.toThrow();
  });
});
