import { Queue, JobsOptions } from 'bullmq';
import IORedis, { Redis } from 'ioredis';
import { OcrJob } from './ocr-client';

export const MAX_SOURCE_TTL_MS = 15 * 60 * 1000;
const HANDLE_RE = /^[a-f0-9]{64}$/;
const MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function safeJob(job: OcrJob): OcrJob {
  if (!job.jobId || !/^[A-Za-z0-9._-]{1,128}$/.test(job.jobId)) throw new Error('LTCS-OCR-016 無效 jobId');
  if (job.source.kind !== 'local-file' || !HANDLE_RE.test(job.source.handle) || typeof job.source.mimeType !== 'string' || !MIME_TYPES.has(job.source.mimeType)) {
    throw new Error('LTCS-OCR-013 佇列只接受短效本機檔案 handle；禁止 base64/URI');
  }
  if (!Number.isInteger(job.source.bytes) || job.source.bytes <= 0 || job.source.bytes > 7_000_000) {
    throw new Error('LTCS-OCR-014 本機檔案大小無效');
  }
  const expires = Date.parse(job.source.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + MAX_SOURCE_TTL_MS) {
    throw new Error('LTCS-OCR-015 本機檔案 handle 到期時間無效或超過短效期限');
  }
  return {
    jobId: job.jobId,
    tenant: job.tenant,
    source: { kind: 'local-file', mimeType: job.source.mimeType, handle: job.source.handle, bytes: job.source.bytes, expiresAt: new Date(expires).toISOString() },
  };
}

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
 * 入列一筆 OCR job。M4：BullMQ jobId 以 `tenant#jobId` 命名空間，避免跨租戶碰撞/阻斷/結果錯配。
 * 註：分隔符用 `#` 不用 `:`——BullMQ v5 的 custom id【不得含 `:`】（會擲 "Custom Id cannot contain :"）；
 *     jobId 已限 `[A-Za-z0-9._-]`（不含 `#`），故 `#` 為無歧義且相容的分隔符（真 Redis 端到端測試證）。
 */
export async function enqueueOcr(queue: Queue<OcrJob>, job: OcrJob): Promise<void> {
  if (!job.tenant || job.tenant.includes(':')) {
    throw new Error('LTCS-OCR-005 無效 tenant（不得為空或含冒號）');
  }
  const sanitized = safeJob(job);
  await queue.add('ocr', sanitized, { ...DEFAULT_JOB_OPTS, jobId: `${sanitized.tenant}#${sanitized.jobId}` });
}
