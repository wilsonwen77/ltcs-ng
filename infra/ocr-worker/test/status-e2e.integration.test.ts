import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRedis, createQueue, enqueueOcr } from '../src/queue';
import { createMedicationOcrWorker } from '../src/ocr/pipeline';
import type { LocalOcrEngine } from '../src/ocr/local-engine';
import { EncryptedOcrArtifactStore } from '../src/artifact-store';
import { LocalSourceHandleProducer } from '../src/producer/source-handle';
import { reportPharmacistOcrStatus } from '../src/ocr/status-reporter';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';

describe('OCR worker → BFF status 真整合', () => {
  it('consumes Redis job and posts only needs-review status to HTTP BFF', async () => {
    const probe = createRedis(REDIS_URL); probe.on('error', () => undefined);
    try { await Promise.race([probe.ping(), new Promise((_, reject) => setTimeout(() => reject(new Error('redis unavailable')), 1500))]); } catch { probe.disconnect(); return; } finally { probe.disconnect(); }
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-status-e2e-')); const connection = createRedis(REDIS_URL); connection.on('error', () => undefined); const queueName = `ocr-status-e2e-${process.pid}-${Date.now()}`; const queue = createQueue(queueName, connection); const producer = new LocalSourceHandleProducer(join(dir, 'registry')); const artifacts = new EncryptedOcrArtifactStore(join(dir, 'artifacts'), Buffer.alloc(32, 9)); const engine: LocalOcrEngine = { name: 'local-cpu', async recognize() { return { text: 'SYNTHETIC-MEDICATION-TEXT', confidence: 0.9, blocks: [] }; } };
    let received: any;
    const server: Server = createServer((req, res) => { let body = ''; req.on('data', (chunk) => { body += String(chunk); }); req.on('end', () => { received = JSON.parse(body); res.statusCode = 201; res.end('{}'); }); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve())); const address = server.address(); const port = typeof address === 'object' && address ? address.port : 0; const worker = createMedicationOcrWorker(queueName, connection, producer, engine, 1, artifacts);
    try {
      const src = join(dir, 'paper.jpg'); await writeFile(src, Buffer.from('synthetic-image')); const source = await producer.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 }); await enqueueOcr(queue, { jobId: 'status-e2e-1', tenant: 'tenant-A', source });
      await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => reject(new Error('worker timeout')), 10_000); worker.on('completed', async (job, result) => { clearTimeout(timer); try { await reportPharmacistOcrStatus(`http://127.0.0.1:${port}`, result, job.data.source.kind === 'local-file' ? job.data.source.handle : ''); resolve(); } catch (error) { reject(error); } }); worker.on('failed', (_job, error) => { clearTimeout(timer); reject(error); }); });
      expect(received).toMatchObject({ jobId: 'status-e2e-1', state: 'needs-review', reviewRequired: true, fhirWrite: 'blocked-until-pharmacist-confirmation' }); expect(received.text).toBeUndefined(); expect(received.fields).toBeUndefined();
    } finally { await worker.close(); await queue.obliterate({ force: true }).catch(() => undefined); await queue.close(); connection.disconnect(); await new Promise<void>((resolve) => server.close(() => resolve())); await rm(dir, { recursive: true, force: true }); }
  }, 20_000);
});
