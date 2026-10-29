import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWound, listWounds } from '../api/wound';

const WOUND_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-assessment';
const WOUND_SITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-site';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const wound = (id: string, site: string, stage: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: WOUND_CODE_SYSTEM, code: 'pressure-injury' }], text: '壓瘡評估' },
  bodySite: { coding: [{ system: WOUND_SITE_SYSTEM, code: site }] },
  valueString: stage,
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('wound api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createWound：POST 帶 Idempotency-Key(wnd-)＋部位/分期', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: wound('w-1', 'sacrum', 'stage-2') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createWound({ patientId: 'pat-1', site: 'sacrum', stage: 'stage-2' });
    expect(r).toMatchObject({ id: 'w-1', site: 'sacrum', stage: 'stage-2' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/wounds$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^wnd-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', site: 'sacrum', stage: 'stage-2' });
  });

  it('createWound：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createWound({ patientId: '../x', site: 'heel', stage: 'stage-1' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createWound：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createWound({ patientId: 'pat-1', site: 'heel', stage: 'stage-1' })).rejects.toThrow();
  });

  it('listWounds：映射部位/分期/備註；非壓瘡碼被排除', async () => {
    const nonWound = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [wound('w-1', 'sacrum', 'stage-3', '滲液'), wound('w-2', 'heel', 'healed'), nonWound],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listWounds('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/wounds\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2); // 非壓瘡 Observation 被排除
    expect(rows[0]).toMatchObject({ site: 'sacrum', stage: 'stage-3', note: '滲液' });
    expect(rows[1]).toMatchObject({ site: 'heel', stage: 'healed' });
  });
});
