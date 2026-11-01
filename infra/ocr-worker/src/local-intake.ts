import { LocalSourceHandleProducer } from './producer/source-handle';
import { createQueue, enqueueOcr } from './queue';
import type { OcrJob } from './ocr-client';
import type { Redis } from 'ioredis';

export interface LocalIntakeInput { jobId: string; tenant: string; realPath: string; mimeType: string; ttlMs?: number; }

/** 地端 agent 的唯一入口：先產生短效 opaque handle，再把最小 descriptor 入列；不讀取或上傳原圖。 */
export async function registerAndEnqueueLocalFile(input: LocalIntakeInput, producer: LocalSourceHandleProducer, queue: Parameters<typeof enqueueOcr>[0]): Promise<OcrJob> {
  const source = await producer.produce(input.realPath, { mimeType: input.mimeType, ...(input.ttlMs === undefined ? {} : { ttlMs: input.ttlMs }) });
  const job: OcrJob = { jobId: input.jobId, tenant: input.tenant, source };
  await enqueueOcr(queue, job);
  return job;
}

/** 方便正式組裝時明確建立 queue；保留在 agent 層，BFF 不得呼叫此函式。 */
export function localQueue(queueName: string, connection: Redis) { return createQueue(queueName, connection); }
