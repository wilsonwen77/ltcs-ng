import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandover, listHandovers } from '../api/handover';

const SHIFT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-shift';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const comm = (id: string, shift: string, note: string, priority = 'routine') => ({
  resourceType: 'Communication', id, priority, sent: '2026-10-29T06:00:00Z',
  category: [{ coding: [{ system: SHIFT_SYSTEM, code: shift }] }],
  payload: [{ contentString: note }],
});

describe('handover api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createHandover：POST 帶 Idempotency-Key(hand-)＋班別/內容/優先度', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: { resourceType: 'Communication', id: 'h-1' } }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createHandover({ patientId: 'pat-1', shift: 'night', note: '夜間安穩', priority: 'urgent' });
    expect(r.id).toBe('h-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handovers$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^hand-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', shift: 'night', note: '夜間安穩', priority: 'urgent' });
  });

  it('createHandover：非法個案 id／空內容 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createHandover({ patientId: '../x', shift: 'day', note: 'x' })).rejects.toThrow();
    await expect(createHandover({ patientId: 'pat-1', shift: 'day', note: '   ' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createHandover：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createHandover({ patientId: 'pat-1', shift: 'day', note: '測試' })).rejects.toThrow();
  });

  it('listHandovers：映射班別/內容/優先度', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [comm('h-1', 'day', '血壓偏高', 'urgent'), comm('h-2', 'evening', '進食正常')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listHandovers('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handovers\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'h-1', shift: 'day', note: '血壓偏高', priority: 'urgent' });
    expect(rows[1]).toMatchObject({ shift: 'evening', priority: 'routine' });
  });
});
