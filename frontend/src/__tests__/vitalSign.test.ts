import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVitalSign, latestByType, listVitalSigns, trendByType, VITAL_TYPES, type VitalRow } from '../api/vitalSign';

const LOINC_SYSTEM = 'http://loinc.org';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const obs = (id: string, loinc: string, value: number, unit: string) => ({
  resourceType: 'Observation', id,
  effectiveDateTime: '2026-10-28T06:00:00Z',
  code: { coding: [{ system: LOINC_SYSTEM, code: loinc }] },
  valueQuantity: { value, unit },
});

describe('vitalSign api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createVitalSign：POST 帶 Idempotency-Key(vital-)＋type/value，回傳落地 id', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: { resourceType: 'Observation', id: 'v-1' } }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createVitalSign({ patientId: 'pat-1', type: 'temperature', value: 36.8 });
    expect(r.id).toBe('v-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/vital-signs$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^vital-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', type: 'temperature', value: 36.8 });
  });

  it('createVitalSign：非法個案 id／非數字值 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createVitalSign({ patientId: '../x', type: 'pulse', value: 70 })).rejects.toThrow();
    await expect(createVitalSign({ patientId: 'pat-1', type: 'pulse', value: Number.NaN })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createVitalSign：後端 400（值域）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ code: 'LTCS-VITAL-400-OUT-OF-RANGE' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createVitalSign({ patientId: 'pat-1', type: 'temperature', value: 420 })).rejects.toThrow();
  });

  it('listVitalSigns：映射型別/值/單位；未知 LOINC → type=null', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2,
      entries: [obs('v-1', VITAL_TYPES.pulse.loinc, 72, '/min'), obs('v-2', '99999-9', 1, 'x')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listVitalSigns('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/vital-signs\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'v-1', type: 'pulse', value: 72, unit: '/min' });
    expect(rows[1].type).toBeNull();
  });

  it('trendByType：依型別整理成時間遞增序列；排除無型別/無值/壞時間', () => {
    const rows: VitalRow[] = [
      { id: 'a', type: 'pulse', value: 80, unit: '/min', effectiveDateTime: '2026-10-29T09:00:00Z' },
      { id: 'b', type: 'pulse', value: 72, unit: '/min', effectiveDateTime: '2026-10-29T07:00:00Z' },
      { id: 'c', type: 'temperature', value: 36.8, unit: 'Cel', effectiveDateTime: '2026-10-29T08:00:00Z' },
      { id: 'd', type: null, value: 1, unit: '', effectiveDateTime: '2026-10-29T08:00:00Z' },
      { id: 'e', type: 'pulse', value: null, unit: '/min', effectiveDateTime: '2026-10-29T08:00:00Z' },
      { id: 'f', type: 'spo2', value: 97, unit: '%', effectiveDateTime: 'bad-date' },
    ];
    const m = trendByType(rows);
    expect(m.get('pulse')!.map((p) => p.value)).toEqual([72, 80]); // 時間遞增
    expect(m.get('temperature')!).toHaveLength(1);
    expect(m.has('spo2')).toBe(false); // 壞時間被排除
    expect(m.has('body-weight' as never)).toBe(false);
  });

  it('latestByType：每型別取時間最新一筆', () => {
    const rows: VitalRow[] = [
      { id: 'a', type: 'pulse', value: 80, unit: '/min', effectiveDateTime: '2026-10-29T09:00:00Z' },
      { id: 'b', type: 'pulse', value: 72, unit: '/min', effectiveDateTime: '2026-10-29T07:00:00Z' },
      { id: 'c', type: 'temperature', value: 36.8, unit: 'Cel', effectiveDateTime: '2026-10-29T08:00:00Z' },
    ];
    const m = latestByType(rows);
    expect(m.get('pulse')!.value).toBe(80); // 09:00 較新
    expect(m.get('temperature')!.value).toBe(36.8);
  });
});
