import { describe, expect, it, vi } from 'vitest';
import { enqueueOcr } from '../src/queue';

describe('OCR queue privacy boundary', () => {
  it('rejects base64 and URI sources before Redis write', async () => {
    const add = vi.fn();
    const queue = { add } as any;
    await expect(enqueueOcr(queue, { jobId: 'j1', tenant: 't1', source: { kind: 'base64', mimeType: 'image/jpeg', data: 'PHI' } })).rejects.toMatchObject({ message: expect.stringContaining('base64/URI') });
    await expect(enqueueOcr(queue, { jobId: 'j2', tenant: 't1', source: { kind: 'uri', mimeType: 'image/jpeg', uri: 'file:///phi' } })).rejects.toMatchObject({ message: expect.stringContaining('base64/URI') });
    expect(add).not.toHaveBeenCalled();
  });

  it('only writes a short-lived local handle job', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    await enqueueOcr({ add } as any, { jobId: 'j3', tenant: 't1', source: { kind: 'local-file', mimeType: 'image/jpeg', handle: 'a'.repeat(64), bytes: 12, expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    expect(add).toHaveBeenCalledOnce();
    expect(JSON.stringify(add.mock.calls[0])).not.toContain('PHI');
  });

  it('strips polluted fields and rejects stale handles', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const queue = { add } as any;
    const polluted = { jobId: 'j4', tenant: 't1', source: { kind: 'local-file', mimeType: 'image/jpeg', handle: 'b'.repeat(64), bytes: 12, expiresAt: new Date(Date.now() + 60_000).toISOString(), data: 'PHI', uri: 'file:///phi' }, rawText: 'PHI' } as any;
    await enqueueOcr(queue, polluted);
    expect(JSON.stringify(add.mock.calls[0])).not.toContain('PHI');
    await expect(enqueueOcr(queue, { jobId: 'j5', tenant: 't1', source: { kind: 'local-file', mimeType: 'image/jpeg', handle: 'c'.repeat(64), bytes: 12, expiresAt: new Date(Date.now() - 1).toISOString() } })).rejects.toMatchObject({ message: expect.stringContaining('到期時間') });
    await expect(enqueueOcr(queue, { jobId: 'j6', tenant: 't1', source: { kind: 'local-file', mimeType: 'image/jpeg;data=PHI', handle: 'd'.repeat(64), bytes: 12, expiresAt: new Date(Date.now() + 60_000).toISOString() } as any })).rejects.toMatchObject({ message: expect.stringContaining('base64/URI') });
  });
});
