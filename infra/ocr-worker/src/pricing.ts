/**
 * 保守成本上界估價（NEW VECTOR 修正，Wilson/控制中樞 2026-10-26：最保守工程解，讓 US$20 成真實天花板）。
 *
 * 原則：每次呼叫的預留額必須 **≥ 該次真實帳單上界**，則「累計預留 ≤ 上限」即保證真帳單 ≤ 上限。
 * 因此一律**高估不低估**——輸入以「單圖 token 上界 + prompt 上界」、輸出以 maxOutputTokens，單價用
 * 官方定價的保守（偏高）值，再乘安全係數。寧可少打幾次，不可超支。
 */

export interface CostModel {
  /** input 單價 USD / 1k tokens（保守偏高）。 */
  inputUsdPer1k: number;
  /** output 單價 USD / 1k tokens（保守偏高）。 */
  outputUsdPer1k: number;
  /** 單張圖片 token 上界（Gemini 1.5 單圖經 resize/tiling 上界 ~4128，取保守高估）。 */
  maxImageTokens: number;
  /** 固定 prompt token 上界。 */
  maxPromptTokens: number;
  /** 強制的最大輸出 token（同時寫入 generationConfig.maxOutputTokens）。 */
  maxOutputTokens: number;
  /** 安全係數（再放大，吸收定價/換算誤差）。 */
  safetyFactor: number;
}

/** Gemini 1.5 單圖 token 上界的保守高估（文件: resize ≤3072²、768 tiles×258 ≈ 4128）。 */
export const DEFAULT_MAX_IMAGE_TOKENS = 6000;
export const DEFAULT_MAX_PROMPT_TOKENS = 200;

/**
 * 每次呼叫的保守成本上界（USD）。高估不低估。
 * = ((maxImageTokens + maxPromptTokens) × inputPrice + maxOutputTokens × outputPrice) × safetyFactor
 */
export function estimatePerCallUsd(m: CostModel): number {
  const inputTokensUB = m.maxImageTokens + m.maxPromptTokens;
  const raw =
    (inputTokensUB / 1000) * m.inputUsdPer1k +
    (m.maxOutputTokens / 1000) * m.outputUsdPer1k;
  const est = raw * m.safetyFactor;
  return Math.round(est * 1e6) / 1e6;
}
