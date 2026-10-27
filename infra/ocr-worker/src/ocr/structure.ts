import type { LocalOcrEngineResult } from './local-engine';

/**
 * 把地端 OCR 輸出結構化為藥品欄位（MVP：藥名候選行）。
 * OCR＝【輔助、須人工覆核、非唯一真實來源】（SPEC §九/§十一）；此處只抽候選、不做權威判定。
 * 所有值皆為 OCR 文字＝敏感，呼叫端須存加密 artifact、不得進 Redis。
 */
export interface OcrField {
  value: string;
  /** 0..1。 */
  confidence: number;
}

export interface MedicationOcrFields {
  /** 全部非空行（去前後空白）＋各自信心。 */
  lines: OcrField[];
  /** 看起來像藥名的候選行（啟發式；仍須人工覆核）。 */
  drugNameCandidates: OcrField[];
}

// 純數字/純標點/過短的行不太可能是藥名；含至少一個中日文字或 2+ 連續英數字母視為候選。
const DRUG_NAME_RE = /[一-鿿぀-ヿ]|[A-Za-z]{2,}/;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export function structureMedication(result: LocalOcrEngineResult): MedicationOcrFields {
  // 以 blocks 為主（帶逐區塊信心）；無 blocks 時退回整體信心切行。
  const blocks = Array.isArray(result.blocks) && result.blocks.length > 0
    ? result.blocks
    : String(result.text ?? '')
        .split(/\r?\n/)
        .map((t) => ({ text: t, confidence: clamp01(result.confidence) }));

  const lines: OcrField[] = [];
  for (const b of blocks) {
    const value = String(b.text ?? '').trim();
    if (value === '') continue;
    lines.push({ value, confidence: clamp01(b.confidence) });
  }
  const drugNameCandidates = lines.filter((l) => DRUG_NAME_RE.test(l.value));
  return { lines, drugNameCandidates };
}
