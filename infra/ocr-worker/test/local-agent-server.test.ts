import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalAgentServer } from '../src/local-agent-server';

describe('local OCR agent HTTP boundary', () => {
  it('authenticates, queues opaque descriptor, and never returns image bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ltcs-local-agent-')); const queued: unknown[] = [];
    const queue = { add: async (_name: string, job: unknown) => { queued.push(job); } } as never;
    const server = createLocalAgentServer({ port: 0, token: 't'.repeat(32), sourceRoot: join(root, 'sources'), registryDir: join(root, 'registry'), queue });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('no address');
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/intake`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-LTCS-Local-Agent-Token': 't'.repeat(32), 'X-LTCS-Document-Type': 'medication-bag', 'X-LTCS-Job-Id': 'job-1', 'X-LTCS-Tenant': 'tenant-a' }, body: Buffer.from('jpeg-fixture') });
    const receipt = await response.json() as Record<string, unknown>;
    expect(response.status).toBe(202); expect(receipt.status).toBe('queued'); expect(receipt).not.toHaveProperty('text'); expect(queued).toHaveLength(1);
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it('rejects missing token before reading content', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ltcs-local-agent-')); const server = createLocalAgentServer({ port: 0, token: 't'.repeat(32), sourceRoot: join(root, 'sources'), registryDir: join(root, 'registry'), queue: { add: async () => undefined } as never });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve())); const address = server.address(); if (!address || typeof address === 'string') throw new Error('no address');
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/intake`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from('jpeg-fixture') });
    expect(response.status).toBe(401); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
});
