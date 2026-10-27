import { Worker, UnrecoverableError, Job } from 'bullmq';
import { Redis } from 'ioredis';
import { OcrClient, OcrJob, OcrStoredResult, OcrCostLimitError, OcrNotConfiguredError, OcrInputTooLargeError, OcrCloudImageBlockedError, OcrSourceExpiredError } from './ocr-client';
import { OcrArtifactStore } from './artifact-store';

type OcrJobLike = Pick<Job<OcrJob>, 'data'>;

/** 可單測的處理核心；隱私／成本／設定錯誤必須轉成 BullMQ 不可重試錯誤。 */
export async function processOcrJob(job: OcrJobLike, client: OcrClient, artifacts: OcrArtifactStore): Promise<OcrStoredResult> {
  try {
    if (job.data.source.kind !== 'local-file') throw new OcrCloudImageBlockedError();
    if (!/^[a-f0-9]{64}$/.test(job.data.source.handle) || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(job.data.source.mimeType)) {
      throw new OcrCloudImageBlockedError();
    }
    const expires = Date.parse(job.data.source.expiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) throw new OcrSourceExpiredError();
    const result = await client.recognize(job.data);
    const textHandle = await artifacts.put(job.data.jobId, result.text);
    if (!/^[a-f0-9]{64}$/.test(textHandle) || result.jobId !== job.data.jobId || result.tenant !== job.data.tenant || !/^[a-z0-9-]{1,32}$/.test(client.provider)) {
      throw new UnrecoverableError('LTCS-OCR-018 OCR result metadata invalid');
    }
    const confidence = typeof result.confidence === 'number' && Number.isFinite(result.confidence) && result.confidence >= 0 && result.confidence <= 1
      ? result.confidence : undefined;
    return { jobId: job.data.jobId, tenant: job.data.tenant, provider: client.provider, textHandle, ...(confidence === undefined ? {} : { confidence }) };
  } catch (e) {
    if (e instanceof OcrCostLimitError || e instanceof OcrNotConfiguredError || e instanceof OcrInputTooLargeError || e instanceof OcrCloudImageBlockedError || e instanceof OcrSourceExpiredError) {
      throw new UnrecoverableError((e as Error).message);
    }
    throw e;
  }
}

/**
 * 建立 OCR worker：取 job → client.recognize → 回 result。
 * 可重試 vs fail-closed：
 *  - 成本上限 / 未配置 → {@link UnrecoverableError}（BullMQ 不再 retry、不重複外呼嘗試）。
 *  - 其他辨識失敗 → 照常拋（BullMQ 依 attempts+backoff 重試）。
 */
export function createOcrWorker(
  queueName: string,
  connection: Redis,
  client: OcrClient,
  concurrency: number,
  artifacts: OcrArtifactStore,
): Worker<OcrJob, OcrStoredResult> {
  return new Worker<OcrJob, OcrStoredResult>(
    queueName,
    (job: Job<OcrJob>): Promise<OcrStoredResult> => processOcrJob(job, client, artifacts),
    { connection, concurrency },
  );
}
