import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElimination, listEliminations, traitsFor } from '../api/elimination';

const ELIMINATION_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination';
const ELIMINATION_TRAIT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-trait';
const CONTINENCE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-elimination-continence';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const elim = (id: string, kind: string, trait: string, cont: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: ELIMINATION_CODE_SYSTEM, code: 'elimination-record' }], text: '排泄照護' },
  valueString: kind,
  component: [
    { code: { coding: [{ system: ELIMINATION_TRAIT_SYSTEM, code: trait }] } },
    { code: { coding: [{ system: CONTINENCE_SYSTEM, code: cont }] } },
  ],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('elimination api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('traitsFor：排便給糞便性狀＋none、排尿給尿液性狀＋none', () => {
    expect(traitsFor('bowel')).toContain('stool-watery');
    expect(traitsFor('bowel')).toContain('none');
    expect(traitsFor('bowel')).not.toContain('urine-blood');
    expect(traitsFor('urine')).toContain('urine-blood');
    expect(traitsFor('urine')).not.toContain('stool-hard');
  });

  it('createElimination：POST 帶 Idempotency-Key(elm-)＋種類/性狀/失禁', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: elim('e-1', 'bowel', 'stool-normal', 'incontinent') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createElimination({ patientId: 'pat-1', kind: 'bowel', trait: 'stool-normal', continence: 'incontinent' });
    expect(r).toMatchObject({ id: 'e-1', kind: 'bowel', trait: 'stool-normal', continence: 'incontinent' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/eliminations$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^elm-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', kind: 'bowel', trait: 'stool-normal', continence: 'incontinent' });
  });

  it('createElimination：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createElimination({ patientId: '../x', kind: 'urine', trait: 'urine-normal', continence: 'continent' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createElimination：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ code: 'LTCS-ELIM-400-KIND-TRAIT-MISMATCH' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createElimination({ patientId: 'pat-1', kind: 'bowel', trait: 'urine-blood', continence: 'continent' })).rejects.toThrow();
  });

  it('listEliminations：映射種類/性狀/失禁/備註；非排泄碼被排除', async () => {
    const nonElim = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [elim('e-1', 'bowel', 'stool-watery', 'continent', '腹瀉'), elim('e-2', 'urine', 'urine-blood', 'incontinent'), nonElim],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listEliminations('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/eliminations\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'bowel', trait: 'stool-watery', continence: 'continent', note: '腹瀉' });
    expect(rows[1]).toMatchObject({ kind: 'urine', trait: 'urine-blood', continence: 'incontinent' });
  });
});
