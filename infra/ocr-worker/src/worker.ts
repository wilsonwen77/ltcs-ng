import { Worker, UnrecoverableError, Job } from 'bullmq';
import { Redis } from 'ioredis';
import { OcrClient, OcrJob, OcrResult, OcrCostLimitError, OcrNotConfiguredError, OcrInputTooLargeError } from './ocr-client';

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
): Worker<OcrJob, OcrResult> {
  return new Worker<OcrJob, OcrResult>(
    queueName,
    async (job: Job<OcrJob>): Promise<OcrResult> => {
      try {
        return await client.recognize(job.data);
      } catch (e) {
        if (e instanceof OcrCostLimitError || e instanceof OcrNotConfiguredError || e instanceof OcrInputTooLargeError) {
          // fail-closed：標記不可重試，避免重複觸發（金流紅線/設定缺/輸入過大）。
          throw new UnrecoverableError((e as Error).message);
        }
        throw e; // 可重試
      }
    },
    { connection, concurrency },
  );
}
