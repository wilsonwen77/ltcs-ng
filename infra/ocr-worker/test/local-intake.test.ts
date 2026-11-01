import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalSourceHandleProducer } from '../src/producer/source-handle';
import { registerAndEnqueueLocalFile } from '../src/local-intake';
import { describe, expect, it } from 'vitest';

describe('local intake bridge', () => {
  it('registers metadata handle and enqueues no image content', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ltcs-local-intake-')); const registry = join(root, 'registry'); const sourcePath = join(root, 'paper.jpg');
    await writeFile(sourcePath, Buffer.from('local-only-image-placeholder'));
    const producer = new LocalSourceHandleProducer(registry, () => Date.now(), { sourceRoot: root }); const added: unknown[] = [];
    const queue = { add: async (_name: string, data: unknown) => { added.push(data); } } as never;
    try {
      const job = await registerAndEnqueueLocalFile({ jobId: 'job-local-1', tenant: 'tenant-A', realPath: sourcePath, mimeType: 'image/jpeg' }, producer, queue);
      expect(job.source.kind).toBe('local-file'); if (job.source.kind === 'local-file') expect(job.source.handle).toMatch(/^[a-f0-9]{64}$/); expect(added).toHaveLength(1); expect(JSON.stringify(added[0])).not.toContain('local-only-image-placeholder');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
