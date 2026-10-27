import { describe, it, expect, vi } from 'vitest';
import { buildOcrClient } from '../src/provider-factory';
import { loadConfig, HARD_MONTHLY_CAP_USD, EST_FLOOR_USD } from '../src/config';
import { InMemoryCostGate } from '../src/cost-gate';
import { StubOcrClient } from '../src/clients/stub-ocr-client';
import { GeminiOcrClient } from '../src/clients/gemini';

const gate = () => new InMemoryCostGate(20);

describe('provider-factory 選擇與 fail-closed 降級', () => {
  it('provider=stub → StubOcrClient', () => {
    expect(buildOcrClient(loadConfig({ OCR_PROVIDER: 'stub' } as NodeJS.ProcessEnv), gate())).toBeInstanceOf(StubOcrClient);
  });

  it('provider=gemini + 無金鑰 → 封鎖 adapter（onFallback 觸發）', () => {
    const onFallback = vi.fn();
    const client = buildOcrClient(loadConfig({ OCR_PROVIDER: 'gemini' } as NodeJS.ProcessEnv), gate(), { onFallback });
    expect(client).toBeInstanceOf(GeminiOcrClient);
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it('provider=gemini + 有金鑰仍回封鎖 adapter，不會假裝 OCR 成功', () => {
    const onFallback = vi.fn();
    expect(buildOcrClient(loadConfig({ OCR_PROVIDER: 'gemini', GEMINI_API_KEY: 'KEY' } as NodeJS.ProcessEnv), gate(), { onFallback }))
      .toBeInstanceOf(GeminiOcrClient);
    expect(onFallback).toHaveBeenCalledWith(expect.stringContaining('LTCS-OCR-007'));
  });
});

describe('C1 活證①：端點白名單精確鎖（非黑名單）', () => {
  it('後綴偽裝 googleapis.com.evil.example → 被擋（LTCS-OCR-004）', () => {
    expect(() => loadConfig({ GEMINI_API_BASE: 'https://generativelanguage.googleapis.com.evil.example' } as NodeJS.ProcessEnv))
      .toThrow('LTCS-OCR-004');
  });
  it('任意第三方 attacker.example → 被擋', () => {
    expect(() => loadConfig({ GEMINI_API_BASE: 'https://attacker.example' } as NodeJS.ProcessEnv)).toThrow('LTCS-OCR-004');
  });
  it('中國端點 dashscope → 被擋', () => {
    expect(() => loadConfig({ GEMINI_API_BASE: 'https://dashscope.aliyuncs.com' } as NodeJS.ProcessEnv)).toThrow('LTCS-OCR-004');
  });
  it('大小寫/路徑變體但 origin 正確 → 放行', () => {
    const cfg = loadConfig({ GEMINI_API_BASE: 'https://generativelanguage.googleapis.com/v1beta' } as NodeJS.ProcessEnv);
    expect(cfg.gemini.apiBase).toContain('generativelanguage.googleapis.com');
  });
});

describe('M1 活證③：成本上限程式硬封頂、估價下限', () => {
  it('env 把 limit 抬到 999 → 被夾到 20', () => {
    const cfg = loadConfig({ OCR_MONTHLY_LIMIT_USD: '999' } as NodeJS.ProcessEnv);
    expect(cfg.monthlyLimitUsd).toBe(HARD_MONTHLY_CAP_USD);
    expect(cfg.monthlyLimitUsd).toBe(20);
  });
  it('env 把 limit 設更低(5) → 採用更低值', () => {
    expect(loadConfig({ OCR_MONTHLY_LIMIT_USD: '5' } as NodeJS.ProcessEnv).monthlyLimitUsd).toBe(5);
  });
  it('定價 env 設極小 → 動態估價被夾到 EST_FLOOR 下限（不可趨零）', () => {
    const cfg = loadConfig({
      GEMINI_INPUT_USD_PER_1K: '0.0000001',
      GEMINI_OUTPUT_USD_PER_1K: '0.0000001',
      OCR_COST_SAFETY_FACTOR: '1',
    } as NodeJS.ProcessEnv);
    expect(cfg.estCostPerCallUsd).toBe(EST_FLOOR_USD);
  });
  it('預設上限 20、est 為動態保守值(非固定 0.02)、apiBase=Google', () => {
    const cfg = loadConfig({} as NodeJS.ProcessEnv);
    expect(cfg.monthlyLimitUsd).toBe(20);
    expect(cfg.estCostPerCallUsd).toBeGreaterThan(0);
    expect(cfg.estCostPerCallUsd).not.toBe(0.02);
    expect(cfg.gemini.apiBase).toContain('generativelanguage.googleapis.com');
  });
});
