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
 *  - provider=gemini → 回永遠擲 LTCS-OCR-007 的封鎖 adapter。OcrJob 是影像介面，敏感藥袋／處方箋不得外送。
 *  - 未來只有獨立的「本機 OCR→去識別→殘留檢核→最小文字」介面可接 Gemini 文字後處理。
 * 注意：此函式不接觸金鑰「值」，只依 apiKeyPresent 決策。
 */
export function buildOcrClient(cfg: OcrConfig, costGate: CostGate, deps: FactoryDeps = {}): OcrClient {
  if (cfg.provider === 'gemini') {
    deps.onFallback?.('LTCS-OCR-007：Gemini 影像路徑依隱私政策封鎖；工作將 fail-closed，不產生假 OCR 成功');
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
