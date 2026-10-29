import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHygiene, listHygienes } from '../api/hygiene';

const HYGIENE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene';
const SKIN_OBS_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-hygiene-skin-obs';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const hyg = (id: string, type: string, skin: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: HYGIENE_CODE_SYSTEM, code: 'hygiene-record' }], text: '沐浴清潔' },
  valueString: type,
  component: [{ code: { coding: [{ system: SKIN_OBS_SYSTEM, code: skin }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('hygiene api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createHygiene：POST 帶 Idempotency-Key(hyg-)＋類型/皮膚觀察', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: hyg('h-1', 'bed-bath', 'normal') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createHygiene({ patientId: 'pat-1', hygieneType: 'bed-bath', skinObservation: 'normal' });
    expect(r).toMatchObject({ id: 'h-1', hygieneType: 'bed-bath', skinObservation: 'normal' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/hygienes$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^hyg-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', hygieneType: 'bed-bath', skinObservation: 'normal' });
  });

  it('createHygiene：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createHygiene({ patientId: '../x', hygieneType: 'shower', skinObservation: 'normal' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createHygiene：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createHygiene({ patientId: 'pat-1', hygieneType: 'shower', skinObservation: 'normal' })).rejects.toThrow();
  });

  it('listHygienes：映射類型/皮膚/備註；非清潔碼被排除', async () => {
    const nonHyg = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [hyg('h-1', 'perineal-care', 'redness', '骶骨發紅'), hyg('h-2', 'oral-care', 'not-observed'), nonHyg],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listHygienes('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/hygienes\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ hygieneType: 'perineal-care', skinObservation: 'redness', note: '骶骨發紅' });
    expect(rows[1]).toMatchObject({ hygieneType: 'oral-care', skinObservation: 'not-observed' });
  });
});
