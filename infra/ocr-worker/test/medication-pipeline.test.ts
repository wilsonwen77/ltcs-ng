import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UnrecoverableError } from 'bullmq';
import { LocalSourceHandleProducer } from '../src/producer/source-handle';
import { EncryptedOcrArtifactStore, type OcrArtifactStore } from '../src/artifact-store';
import { processMedicationOcrJob } from '../src/ocr/pipeline';
import type { LocalOcrEngine, LocalOcrEngineResult } from '../src/ocr/local-engine';
import type { OcrJob } from '../src/ocr-client';

const DRUG = '普拿疼 500mg'; // 當作「原文」敏感標記：絕不得出現在回 Redis 的 result

function fakeEngine(result: LocalOcrEngineResult): LocalOcrEngine & { calls: Array<{ realPath: string; mimeType: string }> } {
  const calls: Array<{ realPath: string; mimeType: string }> = [];
  return {
    name: 'local-cpu',
    calls,
    async recognize(realPath: string, mimeType: string) {
      calls.push({ realPath, mimeType });
      return result;
    },
  };
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-pipe-'));
  const src = join(dir, 'rx.jpg');
  await writeFile(src, Buffer.from('fake-jpeg-bytes'));
  const now = 1_700_000_000_000;
  const producer = new LocalSourceHandleProducer(join(dir, 'registry'), () => now);
  const source = await producer.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
  const job: OcrJob = { jobId: 'rx-1', tenant: 'tenant-A', source };
  return { dir, src, producer, job };
}

describe('processMedicationOcrJob 地端藥品 OCR 端到端（注入假引擎、免網路）', () => {
  it('parse→engine→結構化→分層：敏感內容進加密 artifact、Redis 結果只有 handle＋摘要（無原文）', async () => {
    const { dir, src, producer, job } = await setup();
    try {
      const engine = fakeEngine({
        text: `${DRUG}\n一天三次`,
        confidence: 0.95,
        blocks: [
          { text: DRUG, confidence: 0.95 },
          { text: '一天三次', confidence: 0.92 },
        ],
      });
      // 捕捉送進 artifact 的內容，證明敏感內容走 artifact（非 Redis）。
      let captured = '';
      const artifacts: OcrArtifactStore = {
        put: async (_jobId, text) => {
          captured = text;
          return 'f'.repeat(64);
        },
        get: async () => captured,
        purgeExpired: async () => 0,
      };

      const result = await processMedicationOcrJob({ data: job }, producer, engine, artifacts);

      // 引擎確實收到 producer.parse 解出的本機 realPath（producer 已接進消費端）。
      expect(engine.calls).toHaveLength(1);
      expect(engine.calls[0].realPath).toBe(src);
      expect(engine.calls[0].mimeType).toBe('image/jpeg');

      // Redis 結果：只有 handle＋摘要，【無原文】。
      expect(result.provider).toBe('local-cpu');
      expect(result.textHandle).toBe('f'.repeat(64));
      expect(result.confidence).toBe(0.95);
      expect(result.reviewRequired).toBe(false); // 兩行皆高信心
      expect(result.autoAdoptCount).toBe(2); // 兩行皆含中文＝候選（啟發式粗，MVP 輔助；用法行仍須人工判別）
      expect(JSON.stringify(result)).not.toContain(DRUG); // 🔴 原文不得進 Redis 結果

      // 敏感內容確實進了 artifact（加密存放層）。
      expect(captured).toContain(DRUG);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('低信心藥名 → reviewRequired=true（OCR 輔助、送人工覆核）', async () => {
    const { dir, producer, job } = await setup();
    try {
      const engine = fakeEngine({
        text: DRUG,
        confidence: 0.4,
        blocks: [{ text: DRUG, confidence: 0.4 }],
      });
      const artifacts: OcrArtifactStore = { put: async () => 'f'.repeat(64), get: async () => '', purgeExpired: async () => 0 };
      const result = await processMedicationOcrJob({ data: job }, producer, engine, artifacts);
      expect(result.reviewRequired).toBe(true);
      expect(result.reviewCount).toBe(1);
      expect(result.autoAdoptCount).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('加密 artifact 端到端：真 EncryptedOcrArtifactStore 落檔不含明文原文（靜態加密）', async () => {
    const { dir, producer, job } = await setup();
    const artDir = join(dir, 'artifacts');
    try {
      const engine = fakeEngine({ text: DRUG, confidence: 0.9, blocks: [{ text: DRUG, confidence: 0.9 }] });
      const store = new EncryptedOcrArtifactStore(artDir, Buffer.alloc(32, 7));
      const result = await processMedicationOcrJob({ data: job }, producer, engine, store);
      // 從 artifact 讀回（解密）應含原文；但 Redis 結果不含。
      expect(await store.get(result.textHandle)).toContain(DRUG);
      expect(JSON.stringify(result)).not.toContain(DRUG);
      // 落檔原始位元組（加密）不含明文原文。
      const { readFile } = await import('node:fs/promises');
      const raw = await readFile(join(artDir, `${result.textHandle}.bin`));
      expect(raw.toString('latin1')).not.toContain(DRUG);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('🔴 紅線：非 local-file 來源（雲端影像）→ UnrecoverableError、不辨識', async () => {
    const { dir, producer } = await setup();
    try {
      const engine = fakeEngine({ text: DRUG, confidence: 0.9, blocks: [] });
      const artifacts: OcrArtifactStore = { put: async () => 'f'.repeat(64), get: async () => '', purgeExpired: async () => 0 };
      const badJob = { data: { jobId: 'x', tenant: 't', source: { kind: 'base64', mimeType: 'image/jpeg', data: 'AAAA' } } } as any;
      await expect(processMedicationOcrJob(badJob, producer, engine, artifacts)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(engine.calls).toHaveLength(0); // 根本沒辨識
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fail-closed：來源 handle 已過期（producer.parse 擲 SourceHandleError）→ UnrecoverableError', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-pipe-'));
    const src = join(dir, 'rx.jpg');
    try {
      await writeFile(src, Buffer.from('x'));
      let now = 1_700_000_000_000;
      const producer = new LocalSourceHandleProducer(join(dir, 'registry'), () => now);
      const source = await producer.produce(src, { mimeType: 'image/jpeg', ttlMs: 1000 });
      const job: OcrJob = { jobId: 'rx-1', tenant: 'tenant-A', source };
      now += 1000; // 過期
      const engine = fakeEngine({ text: DRUG, confidence: 0.9, blocks: [] });
      const artifacts: OcrArtifactStore = { put: async () => 'f'.repeat(64), get: async () => '', purgeExpired: async () => 0 };
      await expect(processMedicationOcrJob({ data: job }, producer, engine, artifacts)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(engine.calls).toHaveLength(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
