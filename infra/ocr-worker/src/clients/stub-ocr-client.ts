import { OcrClient, OcrJob, OcrResult } from '../ocr-client';

/**
 * 無金鑰可跑的 stub：不外呼、不扣費。供無金鑰 fallback 與測試。
 * 回固定佔位文字（含 jobId/tenant 回聲，便於佇列端到端驗證），不含真實辨識。
 */
export class StubOcrClient implements OcrClient {
  readonly provider = 'stub';

  async recognize(job: OcrJob): Promise<OcrResult> {
    const kind = job.source.kind;
    return {
      jobId: job.jobId,
      tenant: job.tenant,
      provider: this.provider,
      text: `[stub-ocr] job=${job.jobId} tenant=${job.tenant} source=${kind}`,
      confidence: 0,
    };
  }
}
