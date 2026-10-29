import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTask, listTasks, setTaskStatus } from '../api/handoverTask';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const task = (id: string, status = 'requested', desc = '換藥', priority = 'routine') => ({
  resourceType: 'Task', id, status, priority, description: desc, authoredOn: '2026-10-29T06:00:00Z',
});

describe('handoverTask api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createTask：POST 帶 Idempotency-Key(htask-)＋內容；回傳 requested', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: task('tk-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createTask({ patientId: 'pat-1', description: '換藥', priority: 'urgent' });
    expect(r).toMatchObject({ id: 'tk-1', status: 'requested', description: '換藥' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handover-tasks$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^htask-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', description: '換藥', priority: 'urgent' });
  });

  it('createTask：非法 id／空內容 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createTask({ patientId: '../x', description: 'x' })).rejects.toThrow();
    await expect(createTask({ patientId: 'pat-1', description: '  ' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('setTaskStatus：POST /:id/status，回傳推進後狀態', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: task('tk-1', 'completed') }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await setTaskStatus('tk-1', 'completed');
    expect(r.status).toBe('completed');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handover-tasks\/tk-1\/status$/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ status: 'completed' });
  });

  it('listTasks：映射內容/狀態/優先度', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 2, entries: [task('tk-1', 'requested', '甲', 'urgent'), task('tk-2', 'completed', '乙')],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listTasks('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/handover-tasks\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'tk-1', status: 'requested', description: '甲', priority: 'urgent' });
    expect(rows[1]).toMatchObject({ status: 'completed', priority: 'routine' });
  });
});
