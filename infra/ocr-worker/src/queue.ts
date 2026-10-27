import { Queue, JobsOptions } from 'bullmq';
import IORedis, { Redis } from 'ioredis';
import { OcrJob } from './ocr-client';

/**
 * BullMQ 佇列接線（沿用 infra Redis 7 + AOF；重啟不丟）。
 * 可靠性：attempts + 指數 backoff；job 以 jobId 去重（冪等）。
 */
export const DEFAULT_JOB_OPTS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

export function createRedis(redisUrl: string): Redis {
  // BullMQ 要求 maxRetriesPerRequest=null。
  return new IORedis(redisUrl, { maxRetriesPerRequest: null });
}

export function createQueue(queueName: string, connection: Redis): Queue<OcrJob> {
  return new Queue<OcrJob>(queueName, { connection });
}

/**
 * 入列一筆 OCR job。M4：BullMQ jobId 以 `tenant:jobId` 命名空間，避免跨租戶碰撞/阻斷/結果錯配。
 */
export async function enqueueOcr(queue: Queue<OcrJob>, job: OcrJob): Promise<void> {
  if (!job.tenant || job.tenant.includes(':')) {
    throw new Error('LTCS-OCR-005 無效 tenant（不得為空或含冒號）');
  }
  if (job.source.kind !== 'local-file' || !/^[A-Za-z0-9._-]{1,128}$/.test(job.source.handle)) {
    throw new Error('LTCS-OCR-013 佇列只接受短效本機檔案 handle；禁止 base64/URI');
  }
  if (!Number.isInteger(job.source.bytes) || job.source.bytes <= 0 || !job.source.expiresAt) {
    throw new Error('LTCS-OCR-014 本機檔案 handle 缺少有效大小或到期時間');
  }
  await queue.add('ocr', job, { ...DEFAULT_JOB_OPTS, jobId: `${job.tenant}:${job.jobId}` });
}
