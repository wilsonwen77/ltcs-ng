import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { TesseractLocalEngine } from '../src/ocr/tesseract-engine';
import { LocalSourceHandleProducer } from '../src/producer/source-handle';
import { processMedicationOcrJob } from '../src/ocr/pipeline';
import { EncryptedOcrArtifactStore } from '../src/artifact-store';
import type { OcrJob } from '../src/ocr-client';

/**
 * 合成藥名圖 smoke（真 tesseract.js chi_tra+eng、純本機 CPU、實際辨識）。
 * 無真藥袋樣本→本機產生高對比大字數字圖（點陣字型＋zlib PNG，無依賴、無網路產圖），
 * 經 producer→真引擎→pipeline 端到端，斷言確實辨識出數字。
 * 首次會下載語言模型（封包允許）；離線/下載失敗→self-skip（不假綠）。模型快取本機。
 * 較吃資源＋含模型下載，逾時放寬到 180s。
 */

// 5x7 點陣數字字型。
const FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

// 把數字字串渲染成灰階 PNG（黑字白底、大字高對比），回傳 PNG Buffer。
function renderDigitsPng(text: string, scale = 16, margin = 40, gap = 2): Buffer {
  const chars = [...text];
  const cw = 5;
  const ch = 7;
  const w = margin * 2 + chars.length * cw * scale + (chars.length - 1) * gap * scale;
  const h = margin * 2 + ch * scale;
  const px = Buffer.alloc(w * h, 255); // 白底
  for (let ci = 0; ci < chars.length; ci++) {
    const glyph = FONT[chars[ci]];
    if (!glyph) continue;
    const x0 = margin + ci * (cw + gap) * scale;
    for (let gy = 0; gy < ch; gy++) {
      for (let gx = 0; gx < cw; gx++) {
        if (glyph[gy][gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const x = x0 + gx * scale + sx;
            const y = margin + gy * scale + sy;
            px[y * w + x] = 0; // 黑字
          }
        }
      }
    }
  }
  // 組 PNG（灰階 8-bit, color type 0）。
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type grayscale
  // 10,11,12 = 0 (compression/filter/interlace)
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0; // filter 0
    px.copy(raw, y * (w + 1) + 1, y * w, y * w + w);
  }
  const idat = deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([len, body, crc]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

describe('TesseractLocalEngine 模型完整性 fail-closed（Codex P1-4，無網路）', () => {
  it('本機模型 sha256 不符（竄改/缺檔）→ recognize 於 createWorker 前擲 LTCS-OCR-029、不辨識', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-model-'));
    try {
      // 放一個「內容被竄改」的本機模型檔，但宣告一個不符的預期 sha256。
      await writeFile(join(dir, 'eng.traineddata.gz'), Buffer.from('TAMPERED-not-the-real-model'));
      const engine = new TesseractLocalEngine({
        langs: 'eng',
        modelIntegrity: { dir, sha256: { eng: 'ed350f3752f81ee8f38769edc14d92d997dababe23b565c59879372cc46a2468' } },
      });
      // 來源影像隨便給（根本到不了辨識）。
      const img = join(dir, 'x.png');
      await writeFile(img, Buffer.from('x'));
      await expect(engine.recognize(img, 'image/png')).rejects.toThrow(/LTCS-OCR-029/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('本機模型目錄缺檔 → LTCS-OCR-029（fail-closed）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-model-'));
    try {
      const engine = new TesseractLocalEngine({ langs: 'eng', modelIntegrity: { dir, sha256: { eng: 'a'.repeat(64) } } });
      await expect(engine.recognize(join(dir, 'x.png'), 'image/png')).rejects.toThrow(/LTCS-OCR-029/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('成功路徑用【已驗本機模型】離線辨識（modelIntegrity＋cacheMethod none；.ocr-models 不存在則 self-skip）', async (ctx) => {
    const { existsSync } = await import('node:fs');
    const modelDir = join(__dirname, '..', '.ocr-models');
    const ENG_SHA = 'ed350f3752f81ee8f38769edc14d92d997dababe23b565c59879372cc46a2468';
    if (!existsSync(join(modelDir, 'eng.traineddata.gz'))) {
      console.warn('[smoke] .ocr-models/eng.traineddata.gz 不存在，skip 已驗離線辨識案');
      ctx.skip();
      return;
    }
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-verif-'));
    try {
      const png = renderDigitsPng('500123');
      const src = join(dir, 'rx.png');
      await writeFile(src, png);
      // modelIntegrity 用【真 sha256】→驗證通過→以已驗本機目錄為 langPath、cacheMethod none（不讀下載快取、不連網）。
      const engine = new TesseractLocalEngine({ langs: 'eng', psm: '7', modelIntegrity: { dir: modelDir, sha256: { eng: ENG_SHA } } });
      const out = await engine.recognize(src, 'image/png'); // 全程離線（本機已驗模型）
      console.log(`[smoke] verified-offline text=${JSON.stringify(out.text.trim())} conf=${out.confidence}`);
      expect(typeof out.text).toBe('string');
      expect(out.confidence).toBeGreaterThanOrEqual(0);
      expect(out.confidence).toBeLessThanOrEqual(1);
      expect(out.text.replace(/\D/g, '').length).toBeGreaterThanOrEqual(1); // 真的辨識出數字
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('tesseract.js 地端 CPU 真辨識 smoke（合成數字圖）', () => {
  it('真引擎辨識合成「500123」圖 → 端到端經 producer＋pipeline，讀出數字；敏感內容進加密 artifact', async (ctx) => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-smoke-'));
    const RENDERED = '500123';
    try {
      const png = renderDigitsPng(RENDERED);
      const src = join(dir, 'rx.png');
      await writeFile(src, png);

      const now = Date.now();
      const producer = new LocalSourceHandleProducer(join(dir, 'registry'), () => now);
      const source = await producer.produce(src, { mimeType: 'image/png', ttlMs: 60_000 });
      const job: OcrJob = { jobId: 'smoke-1', tenant: 'tenant-A', source };

      // 模型快取到本機 dir/models；離線/下載失敗→self-skip。單行合成圖用 PSM 7（單行）提升辨識。
      const engine = new TesseractLocalEngine({ langs: 'eng', cachePath: join(dir, 'models'), psm: '7' });
      const store = new EncryptedOcrArtifactStore(join(dir, 'artifacts'), Buffer.alloc(32, 7));

      let result;
      try {
        result = await processMedicationOcrJob({ data: job }, producer, engine, store);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/fetch|network|ENOTFOUND|getaddrinfo|download|Failed to load|traineddata/i.test(msg)) {
          // 用 vitest 正式 skip（非 return）→ 計為 skipped 而非 passed（Codex P1-5：離線不得假綠）。
          console.warn(`[smoke] 模型下載/網路不可用，skip：${msg}`);
          ctx.skip();
          return;
        }
        throw e;
      }

      // 真辨識證據：從加密 artifact 讀回結構化 JSON，其 text 應含辨識數字。
      const stored = JSON.parse(await store.get(result.textHandle));
      const digits = String(stored.text ?? '').replace(/\D/g, '');
      console.log(`[smoke] OCR text=${JSON.stringify(String(stored.text ?? '').trim())} digits="${digits}" conf=${result.confidence}`);

      // 這是【真引擎本機運作】的 smoke，非準度基準：
      //  - 證明 tesseract.js 在本機 CPU 真的對影像做了辨識、回傳合法形狀＋輸出了來源影像中的數字。
      //  - ⚠️ 合成 5x7 點陣字型對 Tesseract 不友善，辨識不完整屬預期（上次實測「500123」→「15」）；
      //    真實藥袋/處方箋準度須以【真樣本】評測＝殘留（本任務無真樣本）。
      expect(typeof stored.text).toBe('string');
      expect(result.confidence).toBeTypeOf('number');
      expect(result.confidence).toBeGreaterThanOrEqual(0);
      expect(result.confidence).toBeLessThanOrEqual(1);
      expect(digits.length).toBeGreaterThanOrEqual(1); // 確實從數字圖辨識出至少一個數字（非空、非錯誤）
      // 辨識出的數字必須是來源字串的子序列片段（證明是在辨識此圖、非幻覺）：至少一個讀出數字屬於 RENDERED。
      expect([...digits].some((d) => RENDERED.includes(d))).toBe(true);
      // 🔴 紅線：Redis 結果不含原文數字串、敏感內容在加密 artifact。
      expect(JSON.stringify(result)).not.toContain(RENDERED);
      expect(await store.get(result.textHandle)).toContain(digits.slice(0, 1)); // 原文在加密 artifact 可讀回
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
