import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRestraint, listRestraints } from '../api/restraint';

const RESTRAINT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint';
const RESTRAINT_CONSENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint-consent';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const restraint = (id: string, type: string, consent: boolean, reason = '躁動跌床風險') => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-30T06:00:00Z',
  code: { coding: [{ system: RESTRAINT_CODE_SYSTEM, code: 'physical-restraint' }], text: '身體約束' },
  valueString: type,
  component: [{ code: { coding: [{ system: RESTRAINT_CONSENT_SYSTEM, code: 'family-consent' }] }, valueBoolean: consent }],
  note: [{ text: `原因：${reason}` }],
});

describe('restraint api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createRestraint：POST 帶 Idempotency-Key(rst-)＋方式/原因/同意', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: restraint('r-1', 'bed-rail', true) }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createRestraint({ patientId: 'pat-1', restraintType: 'bed-rail', reason: '躁動跌床風險', familyConsent: true });
    expect(r).toMatchObject({ id: 'r-1', restraintType: 'bed-rail', familyConsent: true });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/restraints$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^rst-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', restraintType: 'bed-rail', familyConsent: true, reason: '躁動跌床風險' });
  });

  it('createRestraint：非法個案 id／空原因 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createRestraint({ patientId: '../x', restraintType: 'vest', reason: 'x', familyConsent: true })).rejects.toThrow();
    await expect(createRestraint({ patientId: 'pat-1', restraintType: 'vest', reason: '  ', familyConsent: true })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createRestraint：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createRestraint({ patientId: 'pat-1', restraintType: 'vest', reason: '原因', familyConsent: false })).rejects.toThrow();
  });

  it('listRestraints：映射方式/同意/原因', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [restraint('r-1', 'bed-rail', true), restraint('r-2', 'limb', false)],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listRestraints('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/restraints\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ restraintType: 'bed-rail', familyConsent: true });
    expect(rows[1]).toMatchObject({ restraintType: 'limb', familyConsent: false });
  });
});
