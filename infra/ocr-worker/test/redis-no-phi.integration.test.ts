import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { afterEach, describe, expect, it } from 'vitest';
import { enqueueOcr } from '../src/queue';

/**
 * P0 privacy evidence against the actual BullMQ/Redis serialization boundary.
 *
 * This test deliberately uses synthetic markers, never a patient image or OCR
 * text.  It self-skips when the isolated Redis is unavailable; a skip is not a
 * pass and the receipt must retain that residual.
 */
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';
const redis = new IORedis(REDIS_URL, {
  lazyConnect: true,
  enableOfflineQueue: false,
  // BullMQ Worker requires a blocking connection with no retry cap.
  maxRetriesPerRequest: null,
  connectTimeout: 500,
});
const queueName = `ocr-privacy-${process.pid}-${Date.now()}`;
let queue: Queue | undefined;
redis.on('error', () => undefined);

afterEach(async () => {
  if (queue) await queue.obliterate({ force: true }).catch(() => undefined);
});

describe('OCR Redis privacy boundary — real BullMQ serialization', () => {
  it('stores only opaque local handle metadata and a text handle, never PHI/raw image fields', async (ctx) => {
    try {
      await redis.connect();
      await redis.ping();
    } catch {
      redis.disconnect();
      ctx.skip();
      return;
    }
    queue = new Queue(queueName, { connection: redis });
    const marker = 'SYNTHETIC-PHI-MARKER-DO-NOT-STORE';
    const handle = 'a'.repeat(64);
    const jobId = `privacy-${Date.now()}`;
    const pollutedJob = {
      jobId,
      tenant: 'tenant-synthetic',
      source: {
        kind: 'local-file' as const,
        mimeType: 'image/png',
        handle,
        bytes: 12,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        data: marker,
        uri: `file:///synthetic/${marker}`,
      },
      rawText: marker,
    } as any;

    await enqueueOcr(queue!, pollutedJob);
    const stored = await queue!.getJob(`tenant-synthetic#${jobId}`);
    expect(stored).toBeDefined();
    const rawData = JSON.stringify(stored!.data);
    expect(rawData).not.toContain(marker);
    expect(rawData).not.toContain('data');
    expect(rawData).not.toContain('uri');
    expect(stored!.data.source).toEqual(expect.objectContaining({ kind: 'local-file', handle }));

    const worker = new Worker(queueName, async () => ({
      jobId,
      tenant: 'tenant-synthetic',
      provider: 'local-tesseract',
      textHandle: 'b'.repeat(64),
    }), { connection: redis, concurrency: 1 });
    try {
      await new Promise<void>((resolve, reject) => {
        worker.on('completed', () => resolve());
        worker.on('failed', (_job, error) => reject(error));
      });
      const completed = await queue!.getJob(`tenant-synthetic#${jobId}`);
      const rawReturn = JSON.stringify(completed?.returnvalue);
      expect(rawReturn).not.toContain(marker);
      expect(rawReturn).not.toContain('rawText');
      expect(rawReturn).toContain('textHandle');
    } finally {
      await worker.close();
    }
  }, 20_000);
});

