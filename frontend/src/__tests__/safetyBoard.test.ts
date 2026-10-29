import { afterEach, describe, expect, it, vi } from 'vitest';
import { listRestraintBoard } from '../api/restraint';
import { listWoundBoard } from '../api/wound';
import { listFallBoard } from '../api/fall';
import { listAllergyBoard } from '../api/allergy';

const RESTRAINT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-restraint';
const WOUND_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-assessment';
const WOUND_SITE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-wound-site';
const FALL_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fall-event';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

describe('safety board api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listRestraintBoard：跨住民解析 patientId', async () => {
    const r = {
      resourceType: 'Observation', id: 'r-1', status: 'final', valueString: 'bed-rail',
      subject: { reference: 'Patient/pat-A2' },
      code: { coding: [{ system: RESTRAINT_CODE_SYSTEM, code: 'physical-restraint' }] },
      component: [], note: [{ text: '原因：x' }],
    };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [r] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listRestraintBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/restraints\/board$/);
    expect(rows[0]).toMatchObject({ patientId: 'pat-A2', restraintType: 'bed-rail' });
  });

  it('listWoundBoard：跨住民解析 patientId', async () => {
    const w = {
      resourceType: 'Observation', id: 'w-1', status: 'final', valueString: 'stage-4',
      subject: { reference: 'Patient/pat-A1' },
      code: { coding: [{ system: WOUND_CODE_SYSTEM, code: 'pressure-injury' }] },
      bodySite: { coding: [{ system: WOUND_SITE_SYSTEM, code: 'sacrum' }] },
    };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [w] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listWoundBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/wounds\/board$/);
    expect(rows[0]).toMatchObject({ patientId: 'pat-A1', stage: 'stage-4' });
  });

  it('listFallBoard：跨住民解析 patientId', async () => {
    const f = {
      resourceType: 'Observation', id: 'f-1', status: 'final', valueString: 'major',
      subject: { reference: 'Patient/pat-A2' },
      code: { coding: [{ system: FALL_CODE_SYSTEM, code: 'fall-incident' }] },
      component: [],
    };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [f] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listFallBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/falls\/board$/);
    expect(rows[0]).toMatchObject({ patientId: 'pat-A2', injuryLevel: 'major' });
  });

  it('listAllergyBoard：跨住民解析 patientId', async () => {
    const a = {
      resourceType: 'AllergyIntolerance', id: 'a-1', criticality: 'high', category: ['medication'],
      patient: { reference: 'Patient/pat-A1' }, code: { text: '盤尼西林' },
    };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [a] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listAllergyBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/allergies\/board$/);
    expect(rows[0]).toMatchObject({ patientId: 'pat-A1', criticality: 'high', substance: '盤尼西林' });
  });

  it('board 403（patient 層）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'forbidden' }, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listRestraintBoard()).rejects.toThrow();
  });
});
