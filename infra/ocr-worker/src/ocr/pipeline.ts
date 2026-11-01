import { Worker, UnrecoverableError, Job } from 'bullmq';
import { Redis } from 'ioredis';
import {
  OcrJob,
  OcrCloudImageBlockedError,
  OcrNotConfiguredError,
  OcrInputTooLargeError,
  OcrCostLimitError,
  OcrSourceExpiredError,
} from '../ocr-client';
import { OcrArtifactStore } from '../artifact-store';
import { LocalSourceHandleProducer, SourceHandleError } from '../producer/source-handle';
import { LocalOcrEngine } from './local-engine';
import { structureMedication } from './structure';
import { classifyConfidence, DEFAULT_THRESHOLDS, ConfidenceThresholds } from './confidence';

type OcrJobLike = Pick<Job<OcrJob>, 'data'>;
const PROVIDER_RE = /^[a-z0-9-]{1,32}$/;
const HANDLE_RE = /^[a-f0-9]{64}$/;

/**
 * 地端藥品 OCR 的 Redis 結果（可進 Redis）：只含 handle 與分層【摘要 metadata】，【無原文】。
 * 原始 OCR 文字＋結構化藥名欄位＋逐欄位決策＝敏感，只存加密 artifact（textHandle 指向）。
 */
export interface MedicationOcrStoredResult {
  jobId: string;
  tenant: string;
  provider: string;
  textHandle: string;
  confidence?: number;
  /** 分層摘要（無原文）：是否需人工覆核、自動採用/待覆核欄位數。 */
  reviewRequired: boolean;
  autoAdoptCount: number;
  reviewCount: number;
}

/**
 * 地端藥品 OCR 消費管線（把 producer.parse 接進 worker 消費端）：
 *   source 必為 local-file（否則 fail-closed 擋）→ producer.parse(handle) 消費時點重驗存在/權限/MIME/TTL/大小
 *   → 本機 CPU engine.recognize(realPath)（影像絕不外送）→ 結構化藥名候選 → 信心分層（高自動/低人工）
 *   → 把 {text, fields, decisions} 存【加密 artifact】（非 Redis）→ 回 Redis 只放 handle＋分層摘要。
 *
 * 錯誤分類：隱私/來源(SourceHandleError)/過期/未配置/過大/成本 → UnrecoverableError（fail-closed、不重試外呼）；
 *          引擎辨識等暫時性錯 → 照拋（BullMQ attempts+backoff 重試）。
 */
export async function processMedicationOcrJob(
  job: OcrJobLike,
  producer: LocalSourceHandleProducer,
  engine: LocalOcrEngine,
  artifacts: OcrArtifactStore,
  thresholds: ConfidenceThresholds = DEFAULT_THRESHOLDS,
): Promise<MedicationOcrStoredResult> {
  try {
    // 影像 provider 鎖地端：非 local-file 一律擋（不接 base64/uri/雲端影像）。
    if (job.data.source.kind !== 'local-file') throw new OcrCloudImageBlockedError();
    if (!PROVIDER_RE.test(engine.name)) throw new UnrecoverableError('LTCS-OCR-019 OCR engine name 無效');

    // 消費時點以 producer.parse 重新證明來源可用（fail-closed；過期/不存在/權限/大小/MIME 皆擲 SourceHandleError）。
    const resolved = await producer.parse(job.data.source.handle);
    let out;
    try {
      // PDF 來源暫不支援（Codex：tesseract.js 7 不吃 PDF；需本機先 render 成影像）。fail-closed、不重試外呼。
      if (resolved.mimeType === 'application/pdf') {
        throw new UnrecoverableError('LTCS-OCR-028 PDF 來源暫不支援地端辨識（需本機先轉影像）；fail-closed 退件');
      }
      // 純本機 CPU 辨識；Linux 使用 opened fd，Windows 使用由 opened fd
      // 建立且由 finally 清除的私有 snapshot，兩者都不退回可替換路徑。
      if (!resolved.enginePath) throw new UnrecoverableError('LTCS-OCR-029 此平台未提供穩定來源 handle');
      out = await engine.recognize(resolved.enginePath, resolved.mimeType);
    } finally {
      await resolved.close?.();
    }

    // 結構化 + 逐欄位信心分層（OCR＝輔助，低信心→人工）。
    const fields = structureMedication(out);
    const tiering = classifyConfidence(fields, thresholds);

    // 敏感內容（原文＋結構化藥名＋決策）只存【加密 artifact】；Redis 絕不放原文。
    const sensitivePayload = JSON.stringify({ text: out.text, fields, decisions: tiering.decisions });
    const textHandle = await artifacts.put(job.data.jobId, sensitivePayload);

    // 回 Redis 前的 metadata 驗證（防污染）。
    if (!HANDLE_RE.test(textHandle)) throw new UnrecoverableError('LTCS-OCR-018 OCR artifact handle 無效');
    const confidence = typeof out.confidence === 'number' && Number.isFinite(out.confidence) && out.confidence >= 0 && out.confidence <= 1
      ? out.confidence
      : undefined;

    return {
      jobId: job.data.jobId,
      tenant: job.data.tenant,
      provider: engine.name,
      textHandle,
      ...(confidence === undefined ? {} : { confidence }),
      reviewRequired: tiering.reviewRequired,
      autoAdoptCount: tiering.autoAdoptCount,
      reviewCount: tiering.reviewCount,
    };
  } catch (e) {
    // fail-closed 類（不重試）：隱私、來源不可證、過期、未配置、過大、成本。
    if (
      e instanceof OcrCloudImageBlockedError ||
      e instanceof OcrSourceExpiredError ||
      e instanceof OcrNotConfiguredError ||
      e instanceof OcrInputTooLargeError ||
      e instanceof OcrCostLimitError ||
      e instanceof SourceHandleError ||
      e instanceof UnrecoverableError
    ) {
      throw e instanceof UnrecoverableError ? e : new UnrecoverableError((e as Error).message);
    }
    // 其他（引擎暫時性錯）→ 照拋，交 BullMQ 重試。
    throw e;
  }
}

/**
 * 建立地端藥品 OCR worker：取 job → processMedicationOcrJob。engine 為注入（正式＝Tesseract chi_tra 地端）。
 */
export function createMedicationOcrWorker(
  queueName: string,
  connection: Redis,
  producer: LocalSourceHandleProducer,
  engine: LocalOcrEngine,
  concurrency: number,
  artifacts: OcrArtifactStore,
  thresholds: ConfidenceThresholds = DEFAULT_THRESHOLDS,
): Worker<OcrJob, MedicationOcrStoredResult> {
  return new Worker<OcrJob, MedicationOcrStoredResult>(
    queueName,
    (job: Job<OcrJob>): Promise<MedicationOcrStoredResult> => processMedicationOcrJob(job, producer, engine, artifacts, thresholds),
    { connection, concurrency },
  );
}
