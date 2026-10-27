import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createWorker } from 'tesseract.js';
import type { LocalOcrEngine, LocalOcrEngineResult, OcrTextBlock } from './local-engine';

/**
 * 地端 CPU OCR 引擎（Tesseract chi_tra via tesseract.js，Node/WASM、純本機 CPU）。
 *
 * 🔴 地端紅線：辨識全程本機；影像位元組【絕不外送】。tesseract.js 唯一的對外行為是【首次下載語言模型
 * （chi_tra/eng traineddata）】＝封包允許的「引擎+模型安裝」；模型會快取到 cachePath，之後離線可用。
 * 推論階段不送任何影像/文字到雲端。
 *
 * 依賴：tesseract.js@7.0.0（integrity sha512-exPBkd+z+wM1BuMkx/Bjv43OeLBxhL5kKWsz/9JY+DXcXdiBjiAch0V49QR3oAJqCaL5qURE0vx9Eo+G5YE7mA==）。
 * 預設語言 chi_tra+eng（繁中藥名＋拉丁字母/劑量數字）。
 *
 * 記憶體：每次 recognize 建 worker→用後 terminate（釋放 WASM，避免長駐累積；OOM 安全）。
 * 效能殘留：高吞吐可改長駐 worker 池（本 MVP 以安全優先）。
 */
export interface TesseractEngineOptions {
  /** 語言包，預設 'chi_tra+eng'。 */
  langs?: string;
  /** traineddata 來源（本機目錄或 URL）；省略＝tesseract.js 預設 CDN（首次下載）。 */
  langPath?: string;
  /** 模型快取目錄（本機）；下載一次後離線重用。 */
  cachePath?: string;
  /** Tesseract page segmentation mode（如 '7'＝單行、'6'＝單區塊）；省略＝引擎預設（自動版面）。 */
  psm?: string;
  /**
   * 本機模型完整性驗證（【部署強烈建議】，Codex P1-4）：
   *  dir＝本機模型目錄（含 `<lang>.traineddata.gz`）；sha256＝各語言 .gz 的預期雜湊。
   * 設定時：createWorker【前】逐語言驗 sha256，缺檔/不符即 fail-closed 擲錯、不辨識；並以本機 dir 為 langPath（離線、不下載）。
   * 未設定時僅釘 URL（內容未綁定）＝dev 便利；正式部署應提供本項，使「執行期模型＝已記錄 sha256」真正成立。
   */
  modelIntegrity?: { dir: string; sha256: Record<string, string> };
}

// 預設語言模型來源【釘死】（Codex：v7 未設 langPath 時實際抓 jsDelivr best_int，與 provenance 記錄不符）。
// 釘到 OCR-ENGINE-PROVENANCE.md 記錄並 sha256 綁定的來源，使執行期模型＝已記錄模型。
const DEFAULT_LANG_PATH = 'https://tessdata.projectnaptha.com/4.0.0';

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export class TesseractLocalEngine implements LocalOcrEngine {
  readonly name = 'local-cpu';
  private readonly opts: TesseractEngineOptions;

  constructor(opts: TesseractEngineOptions = {}) {
    this.opts = opts;
  }

  // 本機模型 sha256 驗證（Codex P1-4）：createWorker 前逐語言驗 .gz 內容雜湊，缺/不符→fail-closed。
  private async verifyModelIntegrity(langs: string): Promise<string> {
    const mi = this.opts.modelIntegrity!;
    for (const lang of langs.split('+')) {
      const expected = mi.sha256[lang];
      if (!expected) throw new Error(`LTCS-OCR-029 模型完整性：缺語言 ${lang} 的預期 sha256`);
      const file = join(mi.dir, `${lang}.traineddata.gz`);
      let buf: Buffer;
      try {
        buf = await readFile(file);
      } catch {
        throw new Error(`LTCS-OCR-029 模型完整性：找不到本機模型 ${file}`);
      }
      const got = createHash('sha256').update(buf).digest('hex');
      if (got !== expected) throw new Error(`LTCS-OCR-029 模型完整性：${lang} sha256 不符（got ${got.slice(0, 12)}… 期望 ${expected.slice(0, 12)}…）→fail-closed`);
    }
    return mi.dir; // 以本機已驗目錄為 langPath（離線、不下載）
  }

  async recognize(realPath: string, _mimeType: string): Promise<LocalOcrEngineResult> {
    const langs = this.opts.langs ?? 'chi_tra+eng';
    // 有完整性設定 → 先驗本機模型 sha256（fail-closed），並用已驗本機目錄當 langPath。
    const verifiedLangPath = this.opts.modelIntegrity ? await this.verifyModelIntegrity(langs) : undefined;
    const worker = await createWorker(langs, 1, {
      langPath: verifiedLangPath ?? this.opts.langPath ?? DEFAULT_LANG_PATH, // 已驗本機 > 指定 URL > 釘死預設
      // 消除快取旁路（Codex P1-4）：有完整性要求時 cacheMethod:'none'——tesseract.js 不讀既有 cache 的
      // <lang>.traineddata（否則可能「驗 langPath 的 A、實際跑 cache 的 B」），一律用【已驗】langPath 內容。
      ...(verifiedLangPath ? { cacheMethod: 'none' as const } : {}),
      ...(this.opts.cachePath && !verifiedLangPath ? { cachePath: this.opts.cachePath } : {}),
      logger: () => {}, // 不輸出日誌（避免任何 OCR 文字外洩到 log）
      errorHandler: () => {},
    });
    try {
      if (this.opts.psm) await worker.setParameters({ tessedit_pageseg_mode: this.opts.psm as never });
      // output.blocks:true → 取得逐區塊/行/字的信心結構（供結構化與逐欄位分層）。
      const { data } = await worker.recognize(realPath, {}, { blocks: true });
      const blocks: OcrTextBlock[] = [];
      for (const b of data.blocks ?? []) {
        for (const p of b.paragraphs ?? []) {
          for (const l of p.lines ?? []) {
            const text = String(l.text ?? '').trim();
            if (text) blocks.push({ text, confidence: clamp01((l.confidence ?? 0) / 100) });
          }
        }
      }
      return {
        text: String(data.text ?? ''),
        blocks,
        confidence: clamp01((data.confidence ?? 0) / 100),
      };
    } finally {
      await worker.terminate();
    }
  }
}
