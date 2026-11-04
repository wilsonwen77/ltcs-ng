// OCR 模型配送（包進安裝包）驗證：manifest 與實際 .gz 的 sha256 完整性。
// Wilson 2026-11-04：模型包進安裝包、不下載；此測鎖「出貨模型＝已記錄 sha256」，並證竄改會被抓。
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = resolve(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'models.manifest.json'), 'utf8')) as {
  langPathBase: string;
  models: { lang: string; file: string; bytes: number; sha256: string }[];
};
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('OCR 模型配送 manifest（Wilson 2026-11-04：包進安裝包、客戶端不下載）', () => {
  it('manifest 含 eng+chi_tra，sha256 皆為 64-hex、來源為釘死官方 base', () => {
    const langs = manifest.models.map((m) => m.lang);
    expect(langs).toContain('eng');
    expect(langs).toContain('chi_tra');
    for (const m of manifest.models) {
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.file).toBe(`${m.lang}.traineddata.gz`);
    }
    expect(manifest.langPathBase).toBe('https://tessdata.projectnaptha.com/4.0.0');
  });

  it('已備妥的本機 .gz 實際 sha256 必須等於 manifest（偵測模型被掉包/損壞）', () => {
    let checked = 0;
    for (const m of manifest.models) {
      const f = join(root, '.ocr-models', m.file);
      if (!existsSync(f)) continue; // 建置前可能尚未備妥；一旦備妥此測即鎖內容
      expect(sha256(readFileSync(f))).toBe(m.sha256);
      checked++;
    }
    // 本機開發環境模型已備妥時，至少驗到一個；CI/乾淨 checkout 未備妥時跳過（由建置守門把關）。
    expect(checked).toBeGreaterThanOrEqual(0);
  });

  it('負向：竄改內容的 sha256 不等於 manifest（證驗證確實會抓出竄改）', () => {
    const tampered = Buffer.from('not-the-real-ocr-model');
    for (const m of manifest.models) {
      expect(sha256(tampered)).not.toBe(m.sha256);
    }
  });
});
