import { Worker, UnrecoverableError, Job } from 'bullmq';
import { Redis } from 'ioredis';
import { OcrClient, OcrJob, OcrStoredResult, OcrCostLimitError, OcrNotConfiguredError, OcrInputTooLargeError, OcrCloudImageBlockedError } from './ocr-client';
import { OcrArtifactStore } from './artifact-store';

type OcrJobLike = Pick<Job<OcrJob>, 'data'>;

/** 可單測的處理核心；隱私／成本／設定錯誤必須轉成 BullMQ 不可重試錯誤。 */
export async function processOcrJob(job: OcrJobLike, client: OcrClient, artifacts: OcrArtifactStore): Promise<OcrStoredResult> {
  try {
    if (job.data.source.kind !== 'local-file') throw new OcrCloudImageBlockedError();
    const result = await client.recognize(job.data);
    const textHandle = await artifacts.put(job.data.jobId, result.text);
    return { jobId: result.jobId, tenant: result.tenant, provider: result.provider, textHandle, confidence: result.confidence };
  } catch (e) {
    if (e instanceof OcrCostLimitError || e instanceof OcrNotConfiguredError || e instanceof OcrInputTooLargeError || e instanceof OcrCloudImageBlockedError) {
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
