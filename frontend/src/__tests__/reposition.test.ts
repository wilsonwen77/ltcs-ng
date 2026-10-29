import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReposition, listRepositions } from '../api/reposition';

const REPOSITION_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition';
const SKIN_CHECK_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-reposition-skin-check';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const reposition = (id: string, position: string, skin: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: REPOSITION_CODE_SYSTEM, code: 'reposition-record' }], text: '翻身擺位' },
  valueString: position,
  component: [{ code: { coding: [{ system: SKIN_CHECK_SYSTEM, code: skin }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('reposition api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createReposition：POST 帶 Idempotency-Key(rps-)＋姿勢/皮膚', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: reposition('r-1', 'left-lateral', 'intact') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createReposition({ patientId: 'pat-1', position: 'left-lateral', skinCheck: 'intact' });
    expect(r).toMatchObject({ id: 'r-1', position: 'left-lateral', skinCheck: 'intact' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/repositions$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^rps-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', position: 'left-lateral', skinCheck: 'intact' });
  });

  it('createReposition：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createReposition({ patientId: '../x', position: 'supine', skinCheck: 'intact' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createReposition：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createReposition({ patientId: 'pat-1', position: 'supine', skinCheck: 'intact' })).rejects.toThrow();
  });

  it('listRepositions：映射姿勢/皮膚/備註；非翻身碼被排除', async () => {
    const nonReposition = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [reposition('r-1', 'right-lateral', 'redness', '骶骨發紅'), reposition('r-2', 'fowler', 'not-checked'), nonReposition],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listRepositions('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/repositions\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ position: 'right-lateral', skinCheck: 'redness', note: '骶骨發紅' });
    expect(rows[1]).toMatchObject({ position: 'fowler', skinCheck: 'not-checked' });
  });
});
