import { OcrClient } from './ocr-client';
import { OcrConfig } from './config';
import { CostGate } from './cost-gate';
import { StubOcrClient } from './clients/stub-ocr-client';
import { GeminiOcrClient, FetchLike } from './clients/gemini';

export interface FactoryDeps {
  fetchFn?: FetchLike;
  /** 無金鑰降級時通知（不含任何金鑰值）。 */
  onFallback?: (reason: string) => void;
}

/**
 * 依設定建立 OcrClient：
 *  - provider=stub → StubOcrClient。
 *  - provider=gemini + 有金鑰 → GeminiOcrClient（內含成本閘；超額 recognize() 時 fail-closed 拋 OcrCostLimitError）。
 *  - provider=gemini + **無金鑰** → fail-closed 回 StubOcrClient（degraded，不外呼、不扣費）。
 * 注意：此函式不接觸金鑰「值」，只依 apiKeyPresent 決策。
 */
export function buildOcrClient(cfg: OcrConfig, costGate: CostGate, deps: FactoryDeps = {}): OcrClient {
  if (cfg.provider === 'gemini') {
    if (!cfg.gemini.apiKeyPresent) {
      deps.onFallback?.('OCR_PROVIDER=gemini 但無 GEMINI_API_KEY → fail-closed 降級 stub');
      return new StubOcrClient();
    }
    return new GeminiOcrClient(
      {
        apiKey: cfg.gemini.apiKey,
        model: cfg.gemini.model,
        apiBase: cfg.gemini.apiBase,
        estCostPerCallUsd: cfg.estCostPerCallUsd,
        maxImageBytes: cfg.maxImageBytes,
        maxOutputTokens: cfg.maxOutputTokens,
        fetchFn: deps.fetchFn,
      },
      costGate,
    );
  }
  return new StubOcrClient();
}
