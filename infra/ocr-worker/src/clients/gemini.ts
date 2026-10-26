import {
  OcrClient, OcrJob, OcrResult,
  OcrNotConfiguredError, OcrRecognitionError, OcrCostLimitError, OcrInputTooLargeError,
} from '../ocr-client';
import { CostGate } from '../cost-gate';

/** 最小 fetch 介面（可注入 mock；正式用 Node 20 內建 global fetch）。 */
export type FetchLike = (url: string, init: {
  method: string; headers: Record<string, string>; body: string;
}) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface GeminiClientOptions {
  apiKey?: string;        // 不得 log；無則 fail-closed
  model: string;
  apiBase: string;        // config 已白名單精確鎖 Google origin
  estCostPerCallUsd: number;
  maxImageBytes: number;  // NEW VECTOR：inline 圖片上限，超過 fail-closed 退件
  maxOutputTokens: number; // NEW VECTOR：強制最大輸出 token
  fetchFn?: FetchLike;
}

/**
 * 真 Gemini OCR adapter（Wilson 2026-10-26 授權）。掛在可插拔 {@link OcrClient} 後。
 * 安全不變量（Codex 大審修正後）：
 *  - 無金鑰 → {@link OcrNotConfiguredError}（fail-closed，不外呼）。
 *  - 成本閘 reserveOnce 不過 → {@link OcrCostLimitError}（fail-closed，不外呼、不靜默超支）。
 *  - C2：一經計費不退款；transport 模糊失敗視為已送達/已計費。
 *  - M2：金鑰只走 HTTP header `x-goog-api-key`；URL 不含 key；error 不攜帶含 URL 的 cause。
 */
export class GeminiOcrClient implements OcrClient {
  readonly provider = 'gemini';
  private readonly fetchFn: FetchLike;

  constructor(private readonly opts: GeminiClientOptions, private readonly costGate: CostGate) {
    this.fetchFn = opts.fetchFn ?? ((globalThis as unknown as { fetch?: FetchLike }).fetch as FetchLike);
  }

  async recognize(job: OcrJob): Promise<OcrResult> {
    if (!this.opts.apiKey) throw new OcrNotConfiguredError(this.provider);
    if (job.source.kind !== 'base64') {
      throw new OcrRecognitionError(`gemini adapter 目前僅支援 base64 來源（收到 ${job.source.kind}）`);
    }
    if (typeof this.fetchFn !== 'function') {
      throw new OcrNotConfiguredError(this.provider); // 無 fetch 執行期 → 不外呼
    }

    // NEW VECTOR：圖片大小上限——超過即 fail-closed 退件（reserve 前、零外呼），使單次成本有確定上界。
    const imgBytes = job.source.data.length;
    if (imgBytes > this.opts.maxImageBytes) {
      throw new OcrInputTooLargeError(imgBytes, this.opts.maxImageBytes);
    }

    // C2+M4：冪等預留的鍵須含 tenant（`tenant:jobId`），否則兩租戶同名 jobId 會被誤判已計費而漏扣。
    // 同 (tenant,jobId) 重試不重複扣；一經計入**不退款**（含模糊失敗）。
    const costKey = `${job.tenant}:${job.jobId}`;
    const decision = await this.costGate.reserveOnce(costKey, this.opts.estCostPerCallUsd);
    if (!decision.allowed) {
      throw new OcrCostLimitError(decision.period, decision.limitUsd);  // fail-closed，絕不外呼
    }

    // M2：金鑰走 header，URL 不含 key（任何 URL 洩漏都不含金鑰）。
    const url = `${this.opts.apiBase}/v1beta/models/${encodeURIComponent(this.opts.model)}:generateContent`;
    const body = JSON.stringify({
      contents: [{
        parts: [
          { inline_data: { mime_type: job.source.mimeType, data: job.source.data } },
          { text: '請辨識圖片中的所有文字，原樣輸出純文字，不要加說明。' },
        ],
      }],
      // NEW VECTOR：強制最大輸出 token，封住 output 側帳單上界。
      generationConfig: { maxOutputTokens: this.opts.maxOutputTokens },
    });

    let resp: { ok: boolean; status: number; text(): Promise<string> };
    try {
      resp = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.opts.apiKey },
        body,
      });
    } catch {
      // transport 模糊失敗：請求可能已送達/計費 → 不退款（cost 已保守計入）。不攜帶 cause（避免洩任何細節）。
      throw new OcrRecognitionError('Gemini 連線失敗（已保守計費、不退款）');
    }

    if (!resp.ok) {
      // 已送達、遠端回錯：同樣保守計費不退。錯誤只含 status，不含含 key 的 URL。
      throw new OcrRecognitionError(`Gemini HTTP ${resp.status}`);
    }
    const text = extractText(await resp.text());
    return { jobId: job.jobId, tenant: job.tenant, provider: this.provider, text, confidence: undefined };
  }
}

/** 從 Gemini generateContent JSON 取出合併文字。解析失敗→可 retry 錯誤（不攜帶含 key 內容）。 */
function extractText(raw: string): string {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new OcrRecognitionError('Gemini 回應非 JSON'); }
  const cands = (json as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }).candidates;
  if (!cands || cands.length === 0) throw new OcrRecognitionError('Gemini 回應無 candidates');
  const parts = cands[0]?.content?.parts ?? [];
  const text = parts.map((p) => p.text ?? '').join('').trim();
  if (text === '') throw new OcrRecognitionError('Gemini 回應文字為空');
  return text;
}
