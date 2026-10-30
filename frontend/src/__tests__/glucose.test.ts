import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGlucose, listGlucoses, glucoseLevel } from '../api/glucose';

const GLUCOSE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose';
const GLUCOSE_TIMING_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-glucose-timing';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const glu = (id: string, val: number, timing: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-10-29T06:00:00Z',
  code: { coding: [{ system: GLUCOSE_CODE_SYSTEM, code: 'glucose-record' }], text: '血糖' },
  valueQuantity: { value: val, unit: 'mg/dL', code: 'mg/dL' },
  component: [{ code: { coding: [{ system: GLUCOSE_TIMING_SYSTEM, code: timing }] } }],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('glucose api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('glucoseLevel：低/正常/高判讀', () => {
    expect(glucoseLevel(60)).toBe('low');
    expect(glucoseLevel(110)).toBe('normal');
    expect(glucoseLevel(212)).toBe('high');
    expect(glucoseLevel(null)).toBe(null);
  });

  it('createGlucose：POST 帶 Idempotency-Key(glu-)＋mg/dL/時機', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: glu('g-1', 128, 'fasting') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createGlucose({ patientId: 'pat-1', valueMgdl: 128, timing: 'fasting' });
    expect(r).toMatchObject({ id: 'g-1', valueMgdl: 128, timing: 'fasting' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/glucoses$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^glu-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', valueMgdl: 128, timing: 'fasting' });
  });

  it('createGlucose：超範圍/非整數/非法 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createGlucose({ patientId: 'pat-1', valueMgdl: 10, timing: 'fasting' })).rejects.toThrow();
    await expect(createGlucose({ patientId: 'pat-1', valueMgdl: 601, timing: 'fasting' })).rejects.toThrow();
    await expect(createGlucose({ patientId: 'pat-1', valueMgdl: 99.5, timing: 'fasting' })).rejects.toThrow();
    await expect(createGlucose({ patientId: '../x', valueMgdl: 128, timing: 'fasting' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createGlucose：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createGlucose({ patientId: 'pat-1', valueMgdl: 128, timing: 'fasting' })).rejects.toThrow();
  });

  it('listGlucoses：映射 mg/dL/時機/備註；非血糖碼被排除', async () => {
    const nonGlu = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [glu('g-1', 212, 'post-meal', '飯後偏高'), glu('g-2', 95, 'fasting'), nonGlu],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listGlucoses('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/glucoses\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ valueMgdl: 212, timing: 'post-meal', note: '飯後偏高' });
    expect(rows[1]).toMatchObject({ valueMgdl: 95, timing: 'fasting' });
  });
});
