import { afterEach, describe, expect, it, vi } from 'vitest';
import { listHandoverBoard } from '../api/handover';
import { listTaskBoard } from '../api/handoverTask';

const SHIFT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-shift';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const comm = (id: string, pid: string, note: string) => ({
  resourceType: 'Communication', id, priority: 'routine', sent: '2026-10-29T06:00:00Z',
  subject: { reference: `Patient/${pid}` },
  category: [{ coding: [{ system: SHIFT_SYSTEM, code: 'day' }] }],
  payload: [{ contentString: note }],
});
const task = (id: string, pid: string, desc: string) => ({
  resourceType: 'Task', id, status: 'requested', priority: 'urgent', description: desc,
  for: { reference: `Patient/${pid}` },
});

describe('handover board api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listHandoverBoard：跨住民回傳並解析 patientId', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries: [comm('h-1', 'pat-A1', '甲'), comm('h-2', 'pat-A2', '乙')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listHandoverBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handovers\/board$/);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.patientId).sort()).toEqual(['pat-A1', 'pat-A2']);
  });

  it('listTaskBoard：status 過濾帶入 query＋解析 patientId', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [task('t-1', 'pat-A1', '換藥')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listTaskBoard('requested');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handover-tasks\/board\?status=requested$/);
    expect(rows[0]).toMatchObject({ patientId: 'pat-A1', status: 'requested', priority: 'urgent' });
  });

  it('listHandoverBoard：後端 403（patient 層）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'forbidden' }, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listHandoverBoard()).rejects.toThrow();
  });
});
