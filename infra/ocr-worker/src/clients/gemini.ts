import {
  OcrClient, OcrJob, OcrResult,
  OcrRecognitionError, OcrCloudImageBlockedError,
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
 * 舊 Gemini 影像 adapter 僅保留相容型別；依 2026-10-27 隱私紅線，recognize 永遠在外呼前擋下。
 * 後續 Gemini 只能掛在另一個「已通過本機去識別檢核的最小文字」介面，不得重用 OcrJob 影像介面。
 */
export class GeminiOcrClient implements OcrClient {
  readonly provider = 'gemini';
  private readonly fetchFn: FetchLike;

  constructor(private readonly opts: GeminiClientOptions, private readonly costGate: CostGate) {
    this.fetchFn = opts.fetchFn ?? ((globalThis as unknown as { fetch?: FetchLike }).fetch as FetchLike);
  }

  async recognize(job: OcrJob): Promise<OcrResult> {
    void job;
    void this.opts;
    void this.costGate;
    void this.fetchFn;
    // 此介面輸入必定是影像；即使有人繞過 factory 直接 new，也必須在外呼前阻擋。
    throw new OcrCloudImageBlockedError();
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
