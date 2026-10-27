/**
 * 地端 CPU OCR 引擎介面（影像 provider 鎖地端）。
 *
 * 🔴 地端紅線：實作必須【純本機 CPU】辨識，讀本機 realPath、回文字＋分區信心；
 * 影像與原文【絕不送任何雲端/國外 API、不接 Gemini 影像】。此介面即「可插拔引擎」邊界，
 * 預設實作＝Tesseract chi_tra（tesseract.js，Node/WASM、CPU；見 tesseract-engine.ts，第 2 段）。
 * 測試以注入假引擎跑端到端，免網路。
 */
export interface OcrTextBlock {
  /** 單行/區塊文字。 */
  text: string;
  /** 該區塊信心 0..1。 */
  confidence: number;
}

export interface LocalOcrEngineResult {
  /** 全文（換行分隔）。 */
  text: string;
  /** 逐區塊文字＋信心（供結構化與逐欄位分層）。 */
  blocks: OcrTextBlock[];
  /** 整體信心 0..1。 */
  confidence: number;
}

export interface LocalOcrEngine {
  /** 引擎識別名（寫入 provider 稽核；須符 /^[a-z0-9-]{1,32}$/）。 */
  readonly name: string;
  /**
   * 純本機 CPU 辨識一張本機【影像】（image/jpeg|png|webp）。realPath＝已由 producer.parse 重驗存在/權限/MIME/TTL/
   * 大小的本機路徑。⚠️ 不處理 PDF——Tesseract/tesseract.js 不吃 PDF，PDF 須由呼叫端先本機 render 成影像或 fail-closed
   * 退件（見 pipeline LTCS-OCR-028）。絕不外送影像；失敗擲錯（由呼叫端分類可重試/ fail-closed）。
   */
  recognize(realPath: string, mimeType: string): Promise<LocalOcrEngineResult>;
}
