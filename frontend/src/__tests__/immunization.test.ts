import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImmunization, listImmunizations } from '../api/immunization';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const imm = (id: string, vaccine: string, status = 'completed', reason?: string) => ({
  resourceType: 'Immunization', id, status, occurrenceDateTime: '2026-10-29T06:00:00Z',
  vaccineCode: { text: vaccine }, lotNumber: 'L1',
  ...(reason ? { statusReason: { text: reason } } : {}),
});

describe('immunization api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createImmunization：POST 帶 Idempotency-Key(imm-)＋疫苗', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: imm('i-1', '流感疫苗') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createImmunization({ patientId: 'pat-1', vaccine: '流感疫苗', lotNumber: 'L1' });
    expect(r).toMatchObject({ id: 'i-1', vaccine: '流感疫苗', status: 'completed', lotNumber: 'L1' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/immunizations$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^imm-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', vaccine: '流感疫苗', lotNumber: 'L1' });
  });

  it('createImmunization：未接種缺原因／非法 id／空疫苗 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createImmunization({ patientId: 'pat-1', vaccine: '流感', status: 'not-done' })).rejects.toThrow();
    await expect(createImmunization({ patientId: '../x', vaccine: '流感' })).rejects.toThrow();
    await expect(createImmunization({ patientId: 'pat-1', vaccine: '  ' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createImmunization：未接種帶原因 → 送出 notDoneReason', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: imm('i-2', '流感疫苗', 'not-done', '發燒暫緩') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createImmunization({ patientId: 'pat-1', vaccine: '流感疫苗', status: 'not-done', notDoneReason: '發燒暫緩' });
    expect(r).toMatchObject({ status: 'not-done', notDoneReason: '發燒暫緩' });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ status: 'not-done', notDoneReason: '發燒暫緩' });
  });

  it('listImmunizations：映射疫苗/狀態/批號', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [imm('i-1', '流感疫苗'), imm('i-2', 'COVID-19 疫苗', 'not-done', '個案拒絕')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listImmunizations('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/immunizations\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ vaccine: '流感疫苗', status: 'completed', lotNumber: 'L1' });
    expect(rows[1]).toMatchObject({ status: 'not-done', notDoneReason: '個案拒絕' });
  });
});
