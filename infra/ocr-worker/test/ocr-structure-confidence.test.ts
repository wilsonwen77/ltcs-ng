import { describe, expect, it } from 'vitest';
import { structureMedication } from '../src/ocr/structure';
import { classifyConfidence, DEFAULT_THRESHOLDS } from '../src/ocr/confidence';
import type { LocalOcrEngineResult } from '../src/ocr/local-engine';

describe('structureMedication', () => {
  it('以 blocks 抽非空行、過濾藥名候選（含中/英；排除純數字/空白）', () => {
    const r: LocalOcrEngineResult = {
      text: 'x',
      confidence: 0.9,
      blocks: [
        { text: '  普拿疼 500mg  ', confidence: 0.95 },
        { text: '', confidence: 0.9 },
        { text: '   ', confidence: 0.9 },
        { text: '12345', confidence: 0.8 },
        { text: 'Amoxicillin', confidence: 0.7 },
      ],
    };
    const f = structureMedication(r);
    expect(f.lines.map((l) => l.value)).toEqual(['普拿疼 500mg', '12345', 'Amoxicillin']);
    expect(f.candidateLines.map((l) => l.value)).toEqual(['普拿疼 500mg', 'Amoxicillin']); // 12345 不是候選（純數字）
    expect(f.candidateLines[1].confidence).toBe(0.7);
  });

  it('無 blocks 時退回以整體信心切行', () => {
    const r: LocalOcrEngineResult = { text: '阿斯匹靈\n\nBokey', confidence: 0.6, blocks: [] };
    const f = structureMedication(r);
    expect(f.lines.map((l) => l.value)).toEqual(['阿斯匹靈', 'Bokey']);
    expect(f.lines[0].confidence).toBe(0.6);
  });
});

describe('classifyConfidence 信心分層', () => {
  const mk = (vals: Array<[string, number]>): any => ({
    lines: vals.map(([value, confidence]) => ({ value, confidence })),
    candidateLines: vals.map(([value, confidence]) => ({ value, confidence })),
  });

  it('高信心→auto-adopt、低信心→needs-review；reviewRequired 恆真（OCR 一律人工覆核）', () => {
    const t = classifyConfidence(mk([['普拿疼', 0.95], ['安柏寧', 0.5]]), DEFAULT_THRESHOLDS);
    expect(t.decisions[0].decision).toBe('auto-adopt');
    expect(t.decisions[1].decision).toBe('needs-review');
    expect(t.autoAdoptCount).toBe(1);
    expect(t.reviewCount).toBe(1);
    expect(t.reviewRequired).toBe(true);
  });

  it('全高信心→全 auto-adopt（可預填），但 reviewRequired 仍恆為真（高信心不得略過人工，Codex P1-2）', () => {
    const t = classifyConfidence(mk([['普拿疼', 0.9], ['阿斯匹靈', 0.88]]), DEFAULT_THRESHOLDS);
    expect(t.autoAdoptCount).toBe(2);
    expect(t.reviewCount).toBe(0);
    expect(t.reviewRequired).toBe(true); // OCR 一律人工覆核
  });

  it('無任何候選行 → reviewRequired 仍為真（OCR 不得自動放行）', () => {
    const t = classifyConfidence({ lines: [], candidateLines: [] }, DEFAULT_THRESHOLDS);
    expect(t.decisions).toEqual([]);
    expect(t.reviewRequired).toBe(true);
  });

  it('門檻邊界：confidence == autoAdopt → auto-adopt（含端點）', () => {
    const t = classifyConfidence(mk([['x藥', 0.85]]), { autoAdopt: 0.85 });
    expect(t.decisions[0].decision).toBe('auto-adopt');
  });

  it('門檻無效（>1 / <0 / NaN）→ 擲 LTCS-OCR-027', () => {
    expect(() => classifyConfidence(mk([['a藥', 0.9]]), { autoAdopt: 1.5 })).toThrow(/LTCS-OCR-027/);
    expect(() => classifyConfidence(mk([['a藥', 0.9]]), { autoAdopt: -0.1 })).toThrow(/LTCS-OCR-027/);
    expect(() => classifyConfidence(mk([['a藥', 0.9]]), { autoAdopt: NaN })).toThrow(/LTCS-OCR-027/);
  });
});
