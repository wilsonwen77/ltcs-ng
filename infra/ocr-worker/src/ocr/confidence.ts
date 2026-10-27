import type { MedicationOcrFields, OcrField } from './structure';

/**
 * 信心分層骨架（SPEC §九/§十一：高信心可自動採用、低信心送人工；逐欄位門檻）。
 * 注意：OCR 本質為輔助，最終仍須人工覆核；本分層決定「可否自動帶入快選」而非「可否略過人工」。
 */
export type FieldDecision = 'auto-adopt' | 'needs-review';

export interface ConfidenceThresholds {
  /** 逐欄位：confidence >= autoAdopt → 可自動採用；否則 → 送人工覆核。 */
  autoAdopt: number;
}

export const DEFAULT_THRESHOLDS: ConfidenceThresholds = { autoAdopt: 0.85 };

export interface FieldTieringDecision {
  field: string;
  value: string;
  confidence: number;
  decision: FieldDecision;
}

export interface TieringResult {
  decisions: FieldTieringDecision[];
  /** 高信心【可預填】的候選數（供 UI 預帶，仍須人工確認）。 */
  autoAdoptCount: number;
  /** 低信心【需標紅覆核】的候選數。 */
  reviewCount: number;
  /**
   * 整筆是否需人工介入。**OCR 一律須人工覆核**（SPEC §十一：OCR＝輔助、非唯一真實來源），故本值【恆為 true】：
   * 分層只決定哪些候選【預填(auto-adopt)】、哪些【標紅(needs-review)】供人工確認，高信心【不代表可略過人工】。
   */
  reviewRequired: boolean;
}

function decide(field: string, f: OcrField, t: ConfidenceThresholds): FieldTieringDecision {
  const decision: FieldDecision = f.confidence >= t.autoAdopt ? 'auto-adopt' : 'needs-review';
  return { field, value: f.value, confidence: f.confidence, decision };
}

export function classifyConfidence(fields: MedicationOcrFields, thresholds: ConfidenceThresholds = DEFAULT_THRESHOLDS): TieringResult {
  if (!Number.isFinite(thresholds.autoAdopt) || thresholds.autoAdopt < 0 || thresholds.autoAdopt > 1) {
    throw new Error('LTCS-OCR-027 autoAdopt 門檻須在 0..1');
  }
  // 以候選行為分層對象（MVP）；逐欄位判定預填/標紅。
  const decisions = fields.candidateLines.map((c, i) => decide(`candidate[${i}]`, c, thresholds));
  const autoAdoptCount = decisions.filter((d) => d.decision === 'auto-adopt').length;
  const reviewCount = decisions.filter((d) => d.decision === 'needs-review').length;
  // 🔴 OCR 一律須人工覆核（SPEC §十一）：reviewRequired 恆真，高信心不得自動放行、僅供預填。
  const reviewRequired = true;
  return { decisions, autoAdoptCount, reviewCount, reviewRequired };
}
