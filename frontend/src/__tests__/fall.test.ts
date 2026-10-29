import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFall, listFalls } from '../api/fall';

const FALL_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-event';
const FALL_LOCATION_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-location';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const fall = (id: string, loc: string, injury: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: FALL_CODE_SYSTEM, code: 'fall-incident' }], text: '跌倒事件' },
  valueString: injury,
  component: [{ code: { coding: [{ system: FALL_LOCATION_SYSTEM, code: loc }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('fall api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createFall：POST 帶 Idempotency-Key(fll-)＋地點/傷害', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: fall('f-1', 'bathroom', 'minor') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createFall({ patientId: 'pat-1', location: 'bathroom', injuryLevel: 'minor' });
    expect(r).toMatchObject({ id: 'f-1', location: 'bathroom', injuryLevel: 'minor' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/falls$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^fll-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', location: 'bathroom', injuryLevel: 'minor' });
  });

  it('createFall：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createFall({ patientId: '../x', location: 'bedside', injuryLevel: 'none' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createFall：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createFall({ patientId: 'pat-1', location: 'bedside', injuryLevel: 'none' })).rejects.toThrow();
  });

  it('listFalls：映射地點/傷害/備註；非跌倒碼被排除', async () => {
    const nonFall = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [fall('f-1', 'corridor', 'major', '擦傷'), fall('f-2', 'dining', 'none'), nonFall],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listFalls('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/falls\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ location: 'corridor', injuryLevel: 'major', note: '擦傷' });
    expect(rows[1]).toMatchObject({ location: 'dining', injuryLevel: 'none' });
  });
});
