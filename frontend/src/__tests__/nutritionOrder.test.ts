import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNutritionOrder, dietTypeOf, listNutritionOrders } from '../api/nutritionOrder';

const DIET_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-diet-type';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const order = (id: string, diet: string, note?: string) => ({
  resourceType: 'NutritionOrder', id, status: 'active', dateTime: '2026-10-29T06:00:00Z',
  oralDiet: { type: [{ coding: [{ system: DIET_TYPE_SYSTEM, code: diet }] }] },
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('nutritionOrder api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createNutritionOrder：POST 帶 Idempotency-Key(nut-)＋餐型', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: order('n-1', 'diabetic') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createNutritionOrder({ patientId: 'pat-1', dietType: 'diabetic' });
    expect(r).toMatchObject({ id: 'n-1', dietType: 'diabetic' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/nutrition-orders$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^nut-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', dietType: 'diabetic' });
  });

  it('createNutritionOrder：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createNutritionOrder({ patientId: '../x', dietType: 'regular' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createNutritionOrder：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createNutritionOrder({ patientId: 'pat-1', dietType: 'regular' })).rejects.toThrow();
  });

  it('listNutritionOrders：映射餐型/備註；dietTypeOf 取餐型碼', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [order('n-1', 'soft', '少量多餐'), order('n-2', 'tube-feeding')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listNutritionOrders('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/nutrition-orders\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ dietType: 'soft', note: '少量多餐' });
    expect(dietTypeOf(order('n-3', 'renal'))).toBe('renal');
  });
});
