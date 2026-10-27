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
    await enqueueOcr({ add } as any, { jobId: 'j3', tenant: 't1', source: { kind: 'local-file', mimeType: 'image/jpeg', handle: 'h-1', bytes: 12, expiresAt: '2026-10-27T16:00:00Z' } });
    expect(add).toHaveBeenCalledOnce();
    expect(JSON.stringify(add.mock.calls[0])).not.toContain('PHI');
  });
});
