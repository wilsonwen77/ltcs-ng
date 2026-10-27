import { describe, it, expect } from 'vitest';
import { resolveModelIntegrity } from '../src/ocr/model-integrity';

describe('resolveModelIntegrity（Codex 整合退修 Major #2：本機 CPU 模型完整性 fail-closed）', () => {
  const SHA = { eng: 'a'.repeat(64), chi_tra: 'b'.repeat(64) };

  it('allow：設 OCR_MODEL_DIR＋合法 JSON SHA → 回傳 {dir, sha256}', () => {
    const got = resolveModelIntegrity({ OCR_MODEL_DIR: '/app/.ocr-models', OCR_MODEL_SHA256: JSON.stringify(SHA) });
    expect(got).toEqual({ dir: '/app/.ocr-models', sha256: SHA });
  });

  it('deny(fail-closed)：缺 OCR_MODEL_DIR/OCR_MODEL_SHA256 且無逃生口 → 擲 LTCS-OCR-031，拒絕啟動', () => {
    expect(() => resolveModelIntegrity({})).toThrow(/LTCS-OCR-031/);
    expect(() => resolveModelIntegrity({ OCR_MODEL_DIR: '/app/.ocr-models' })).toThrow(/LTCS-OCR-031/);
    expect(() => resolveModelIntegrity({ OCR_MODEL_SHA256: JSON.stringify(SHA) })).toThrow(/LTCS-OCR-031/);
  });

  it('dev 逃生口：OCR_ALLOW_UNVERIFIED_MODEL=1 → 回傳 undefined（略過，僅開發）', () => {
    expect(resolveModelIntegrity({ OCR_ALLOW_UNVERIFIED_MODEL: '1' })).toBeUndefined();
  });

  it('deny：OCR_MODEL_SHA256 非合法 JSON → 擲 LTCS-OCR-030', () => {
    expect(() => resolveModelIntegrity({ OCR_MODEL_DIR: '/d', OCR_MODEL_SHA256: 'not-json' })).toThrow(/LTCS-OCR-030/);
  });

  it('deny：OCR_MODEL_SHA256 為空物件或陣列 → 擲 LTCS-OCR-030', () => {
    expect(() => resolveModelIntegrity({ OCR_MODEL_DIR: '/d', OCR_MODEL_SHA256: '{}' })).toThrow(/LTCS-OCR-030/);
    expect(() => resolveModelIntegrity({ OCR_MODEL_DIR: '/d', OCR_MODEL_SHA256: '[]' })).toThrow(/LTCS-OCR-030/);
  });

  it('逃生口不得蓋過明確但壞的 SHA：設了 DIR＋壞 JSON 仍 fail（不回退逃生口）', () => {
    expect(() => resolveModelIntegrity({
      OCR_MODEL_DIR: '/d', OCR_MODEL_SHA256: 'bad', OCR_ALLOW_UNVERIFIED_MODEL: '1',
    })).toThrow(/LTCS-OCR-030/);
  });
});
