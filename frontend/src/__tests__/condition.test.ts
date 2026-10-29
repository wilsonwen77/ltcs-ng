import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCondition, listConditions } from '../api/condition';

const CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-category';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const cond = (id: string, problem: string, category: string, severity?: string) => ({
  resourceType: 'Condition', id, onsetDateTime: '2026-01-01T00:00:00Z',
  code: { text: problem }, category: [{ coding: [{ system: CATEGORY_SYSTEM, code: category }] }],
  ...(severity ? { severity: { text: severity } } : {}),
});

describe('condition api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createCondition：POST 帶 Idempotency-Key(cond-)＋問題/分類', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: cond('c-1', '第二型糖尿病', 'problem-list-item', 'moderate') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createCondition({ patientId: 'pat-1', problem: '第二型糖尿病', category: 'problem-list-item', severity: 'moderate' });
    expect(r).toMatchObject({ id: 'c-1', problem: '第二型糖尿病', category: 'problem-list-item', severity: 'moderate' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/conditions$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^cond-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', problem: '第二型糖尿病', category: 'problem-list-item', severity: 'moderate' });
  });

  it('createCondition：非法個案 id／空問題 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createCondition({ patientId: '../x', problem: 'x', category: 'problem-list-item' })).rejects.toThrow();
    await expect(createCondition({ patientId: 'pat-1', problem: '  ', category: 'problem-list-item' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createCondition：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createCondition({ patientId: 'pat-1', problem: '高血壓', category: 'problem-list-item' })).rejects.toThrow();
  });

  it('listConditions：映射問題/分類/嚴重度', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [cond('c-1', '高血壓', 'problem-list-item', 'severe'), cond('c-2', '失智症', 'encounter-diagnosis')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listConditions('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/conditions\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ problem: '高血壓', category: 'problem-list-item', severity: 'severe' });
    expect(rows[1]).toMatchObject({ category: 'encounter-diagnosis', severity: null });
  });
});
