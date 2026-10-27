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
  autoAdoptCount: number;
  reviewCount: number;
  /** 任一欄位需人工覆核、或完全沒有藥名候選 → 整筆需人工介入（fail-safe 偏保守）。 */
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
  // 以藥名候選為分層對象（MVP）；逐欄位判定。
  const decisions = fields.drugNameCandidates.map((c, i) => decide(`drugName[${i}]`, c, thresholds));
  const autoAdoptCount = decisions.filter((d) => d.decision === 'auto-adopt').length;
  const reviewCount = decisions.filter((d) => d.decision === 'needs-review').length;
  // 沒有任何藥名候選，或有任一欄位低信心 → 需人工（保守：OCR 不得自動放行）。
  const reviewRequired = decisions.length === 0 || reviewCount > 0;
  return { decisions, autoAdoptCount, reviewCount, reviewRequired };
}
