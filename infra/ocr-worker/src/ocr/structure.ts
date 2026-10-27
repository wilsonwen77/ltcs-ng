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
  /**
   * 「含文字的候選行」（啟發式：含中日文字或 2+ 連續字母）。
   * ⚠️ 命名刻意【不叫 drugName】：OCR 無法判定語意，候選行可能是藥名、也可能是用法/劑量/醫院名；
   * 一律【人工覆核分類】，本模組不冒稱藥名權威（SPEC §十一：OCR＝輔助、非唯一真實來源）。
   */
  candidateLines: OcrField[];
}

// 含文字的候選行：含至少一個中日文字或 2+ 連續英數字母（排除純數字/純標點/過短）。非藥名判定。
const TEXT_LINE_RE = /[一-鿿぀-ヿ]|[A-Za-z]{2,}/;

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
  const candidateLines = lines.filter((l) => TEXT_LINE_RE.test(l.value));
  return { lines, candidateLines };
}
