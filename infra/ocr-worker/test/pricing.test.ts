import { describe, it, expect } from 'vitest';
import { estimatePerCallUsd, DEFAULT_MAX_IMAGE_TOKENS, DEFAULT_MAX_PROMPT_TOKENS } from '../src/pricing';
import { loadConfig } from '../src/config';

const MODEL = {
  inputUsdPer1k: 0.0002,
  outputUsdPer1k: 0.0008,
  maxImageTokens: DEFAULT_MAX_IMAGE_TOKENS,
  maxPromptTokens: DEFAULT_MAX_PROMPT_TOKENS,
  maxOutputTokens: 2048,
  safetyFactor: 2,
};

describe('保守成本上界估價（NEW VECTOR）', () => {
  it('活證②：預留額＝公式保守上界（動態、非固定 0.02）', () => {
    const est = estimatePerCallUsd(MODEL);
    // ((6000+200)/1000*0.0002 + 2048/1000*0.0008) * 2
    const expected = ((6200 / 1000) * 0.0002 + (2048 / 1000) * 0.0008) * 2;
    expect(est).toBeCloseTo(expected, 6);
    expect(est).not.toBe(0.02);              // 非固定舊值
    expect(est).toBeGreaterThan(0);
  });

  it('隨 maxOutputTokens 增加而單調變大（反映真帳單上界）', () => {
    const lo = estimatePerCallUsd({ ...MODEL, maxOutputTokens: 512 });
    const hi = estimatePerCallUsd({ ...MODEL, maxOutputTokens: 8192 });
    expect(hi).toBeGreaterThan(lo);
  });

  it('safetyFactor 放大（高估不低估）', () => {
    const base = estimatePerCallUsd({ ...MODEL, safetyFactor: 1 });
    const safe = estimatePerCallUsd({ ...MODEL, safetyFactor: 2 });
    expect(safe).toBeGreaterThan(base);
    expect(safe).toBeCloseTo(base * 2, 4);   // 放寬精度：避開 round6 捨入誤差
  });

  it('保守上界遠高於 Gemini Flash 真實單次（~US$0.001）＝不低估', () => {
    // 真實近似：input 6200t*$0.075/1M + output 2048t*$0.30/1M ≈ 0.000465+0.000614 ≈ 0.0011
    const realApprox = (6200 / 1e6) * 0.075 + (2048 / 1e6) * 0.30;
    expect(estimatePerCallUsd(MODEL)).toBeGreaterThan(realApprox);
  });

  it('config 整合：loadConfig 的 estCostPerCallUsd 為動態保守值（非 0.02）', () => {
    const cfg = loadConfig({} as NodeJS.ProcessEnv);
    expect(cfg.estCostPerCallUsd).toBeGreaterThan(0);
    expect(cfg.estCostPerCallUsd).not.toBe(0.02);
    expect(cfg.maxImageBytes).toBeGreaterThan(0);
    expect(cfg.maxOutputTokens).toBe(2048);
  });
});
