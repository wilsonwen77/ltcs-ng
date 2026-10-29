import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPain, listPains } from '../api/pain';

const PAIN_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-assessment';
const PAIN_SITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-pain-site';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const pain = (id: string, score: number, site: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-30T06:00:00Z',
  code: { coding: [{ system: PAIN_CODE_SYSTEM, code: 'pain-score-nrs' }] },
  valueInteger: score,
  component: [{ code: { coding: [{ system: PAIN_SITE_SYSTEM, code: site }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('pain api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createPain：POST 帶 Idempotency-Key(pain-)＋分數/部位', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: pain('p-1', 6, 'back') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createPain({ patientId: 'pat-1', score: 6, site: 'back' });
    expect(r).toMatchObject({ id: 'p-1', score: 6, site: 'back' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/pain-assessments$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^pain-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', score: 6, site: 'back' });
  });

  it('createPain：分數越界/非整數/非法 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createPain({ patientId: 'pat-1', score: 11, site: 'head' })).rejects.toThrow();
    await expect(createPain({ patientId: 'pat-1', score: 5.5, site: 'head' })).rejects.toThrow();
    await expect(createPain({ patientId: '../x', score: 3, site: 'head' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createPain：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createPain({ patientId: 'pat-1', score: 4, site: 'back' })).rejects.toThrow();
  });

  it('listPains：映射分數/部位/備註', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [pain('p-1', 8, 'joints', '夜間加劇'), pain('p-2', 2, 'back')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listPains('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/pain-assessments\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ score: 8, site: 'joints', note: '夜間加劇' });
    expect(rows[1]).toMatchObject({ score: 2, site: 'back' });
  });
});
