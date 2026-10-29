import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFluidIntake, listFluidIntakes, sumVolume } from '../api/fluidIntake';

const FLUID_INTAKE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-intake';
const FLUID_ROUTE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-fluid-route';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const fi = (id: string, vol: number, route: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: FLUID_INTAKE_CODE_SYSTEM, code: 'fluid-intake-record' }], text: '水分攝取' },
  valueQuantity: { value: vol, unit: 'mL', code: 'mL' },
  component: [{ code: { coding: [{ system: FLUID_ROUTE_SYSTEM, code: route }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('fluid-intake api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createFluidIntake：POST 帶 Idempotency-Key(fin-)＋毫升/途徑', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: fi('f-1', 250, 'oral') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createFluidIntake({ patientId: 'pat-1', volumeMl: 250, route: 'oral' });
    expect(r).toMatchObject({ id: 'f-1', volumeMl: 250, route: 'oral' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/fluid-intakes$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^fin-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', volumeMl: 250, route: 'oral' });
  });

  it('createFluidIntake：攝取量超範圍/非整數 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createFluidIntake({ patientId: 'pat-1', volumeMl: 0, route: 'oral' })).rejects.toThrow();
    await expect(createFluidIntake({ patientId: 'pat-1', volumeMl: 2001, route: 'oral' })).rejects.toThrow();
    await expect(createFluidIntake({ patientId: 'pat-1', volumeMl: 12.5, route: 'oral' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createFluidIntake：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createFluidIntake({ patientId: '../x', volumeMl: 250, route: 'oral' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('listFluidIntakes：映射毫升/途徑/備註；非水分碼被排除；sumVolume 彙總', async () => {
    const nonFluid = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [fi('f-1', 200, 'oral', '溫開水'), fi('f-2', 300, 'tube'), nonFluid],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listFluidIntakes('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/fluid-intakes\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ volumeMl: 200, route: 'oral', note: '溫開水' });
    expect(rows[1]).toMatchObject({ volumeMl: 300, route: 'tube' });
    expect(sumVolume(rows)).toBe(500);
  });
});
