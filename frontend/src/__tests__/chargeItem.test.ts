import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChargeItem, listChargeItems } from '../api/chargeItem';

const BENEFIT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-benefit-code';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const item = (id: string, code: string, desc: string, qty: number) => ({
  resourceType: 'ChargeItem', id, status: 'billable', occurrenceDateTime: '2026-10-30T06:00:00Z',
  code: { coding: [{ system: BENEFIT_SYSTEM, code }], text: desc },
  quantity: { value: qty },
});

describe('chargeItem api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createChargeItem：POST 帶 Idempotency-Key(chg-)＋給付碼/數量', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: item('c-1', 'BA01', '身體照顧', 2) }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createChargeItem({ patientId: 'pat-1', benefitCode: 'BA01', description: '身體照顧', quantity: 2 });
    expect(r).toMatchObject({ id: 'c-1', benefitCode: 'BA01', description: '身體照顧', quantity: 2 });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/charge-items$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^chg-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', benefitCode: 'BA01', quantity: 2 });
    // 🔴 前端不送金額
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body).priceOverride).toBeUndefined();
  });

  it('createChargeItem：非法給付碼/數量/個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createChargeItem({ patientId: 'pat-1', benefitCode: 'BA-01', description: 'x', quantity: 1 })).rejects.toThrow();
    await expect(createChargeItem({ patientId: 'pat-1', benefitCode: 'BA01', description: 'x', quantity: 0 })).rejects.toThrow();
    await expect(createChargeItem({ patientId: '../x', benefitCode: 'BA01', description: 'x', quantity: 1 })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createChargeItem：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createChargeItem({ patientId: 'pat-1', benefitCode: 'BA01', description: '身體照顧', quantity: 1 })).rejects.toThrow();
  });

  it('listChargeItems：映射給付碼/服務內容/次數', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [item('c-1', 'BA01', '身體照顧', 2), item('c-2', 'D01', '交通接送', 1)],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listChargeItems('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/charge-items\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ benefitCode: 'BA01', description: '身體照顧', quantity: 2 });
    expect(rows[1]).toMatchObject({ benefitCode: 'D01', quantity: 1 });
  });
});
