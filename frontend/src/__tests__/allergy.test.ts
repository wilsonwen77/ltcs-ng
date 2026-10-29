import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAllergy, listAllergies, medicationAllergyNames } from '../api/allergy';
import type { AllergyRow } from '../api/allergy';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const allergy = (id: string, substance: string, category: string, criticality = 'low', reaction?: string) => ({
  resourceType: 'AllergyIntolerance', id, criticality, category: [category], code: { text: substance },
  ...(reaction ? { reaction: [{ manifestation: [{ text: reaction }] }] } : {}),
});

describe('allergy api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createAllergy：POST 帶 Idempotency-Key(alg-)＋過敏原/分類', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: allergy('a-1', '盤尼西林', 'medication', 'high') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createAllergy({ patientId: 'pat-1', substance: '盤尼西林', category: 'medication', criticality: 'high' });
    expect(r).toMatchObject({ id: 'a-1', substance: '盤尼西林', category: 'medication', criticality: 'high' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/allergies$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^alg-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', substance: '盤尼西林', category: 'medication', criticality: 'high' });
  });

  it('createAllergy：非法個案 id／空過敏原 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAllergy({ patientId: '../x', substance: 'x', category: 'food' })).rejects.toThrow();
    await expect(createAllergy({ patientId: 'pat-1', substance: '  ', category: 'food' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createAllergy：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAllergy({ patientId: 'pat-1', substance: '花生', category: 'food' })).rejects.toThrow();
  });

  it('listAllergies：映射過敏原/分類/風險/反應', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [allergy('a-1', '盤尼西林', 'medication', 'high', '紅疹'), allergy('a-2', '花生', 'food')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAllergies('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/allergies\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ substance: '盤尼西林', category: 'medication', criticality: 'high', reaction: '紅疹' });
    expect(rows[1]).toMatchObject({ category: 'food', criticality: 'low' });
  });

  it('medicationAllergyNames：只取藥物類、高風險排前', () => {
    const rows: AllergyRow[] = [
      { id: '1', substance: '阿斯匹靈', category: 'medication', criticality: 'low', reaction: '' },
      { id: '2', substance: '花生', category: 'food', criticality: 'high', reaction: '' },
      { id: '3', substance: '盤尼西林', category: 'medication', criticality: 'high', reaction: '' },
    ];
    expect(medicationAllergyNames(rows)).toEqual(['盤尼西林', '阿斯匹靈']); // 食物排除、high 在前
  });
});
