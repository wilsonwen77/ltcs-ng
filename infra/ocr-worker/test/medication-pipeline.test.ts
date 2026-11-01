import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, afterAll } from 'vitest';
import { UnrecoverableError } from 'bullmq';
import { LocalSourceHandleProducer } from '../src/producer/source-handle';
import { EncryptedOcrArtifactStore, type OcrArtifactStore } from '../src/artifact-store';
import { processMedicationOcrJob, createMedicationOcrWorker } from '../src/ocr/pipeline';
import { createRedis, createQueue, enqueueOcr } from '../src/queue';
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
      expect(engine.calls[0].realPath).not.toBe(await realpath(src));
      expect(process.platform === 'win32' ? engine.calls[0].realPath.endsWith('.ocr') : engine.calls[0].realPath.startsWith('/proc/self/fd/')).toBe(true);
      expect(engine.calls[0].mimeType).toBe('image/jpeg');

      // Redis 結果：只有 handle＋摘要，【無原文】。
      expect(result.provider).toBe('local-cpu');
      expect(result.textHandle).toBe('f'.repeat(64));
      expect(result.confidence).toBe(0.95);
      expect(result.reviewRequired).toBe(true); // OCR 一律人工覆核（高信心僅預填、不略過人工，Codex P1-2）
      expect(result.autoAdoptCount).toBe(2); // 兩行皆含中文＝候選行（啟發式粗、非藥名判定；人工分類）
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

  it('fail-closed（Codex P1-3）：PDF 來源 → UnrecoverableError（tesseract.js 不支援 PDF）、不辨識', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-pipe-'));
    const src = join(dir, 'rx.pdf');
    try {
      await writeFile(src, Buffer.from('%PDF-1.4 fake'));
      const producer = new LocalSourceHandleProducer(join(dir, 'registry'), () => 1_700_000_000_000);
      const source = await producer.produce(src, { mimeType: 'application/pdf', ttlMs: 60_000 });
      const job: OcrJob = { jobId: 'rx-pdf', tenant: 'tenant-A', source };
      const engine = fakeEngine({ text: DRUG, confidence: 0.9, blocks: [] });
      const artifacts: OcrArtifactStore = { put: async () => 'f'.repeat(64), get: async () => '', purgeExpired: async () => 0 };
      await expect(processMedicationOcrJob({ data: job }, producer, engine, artifacts)).rejects.toThrow(/LTCS-OCR-028/);
      expect(engine.calls).toHaveLength(0); // 未進引擎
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

/**
 * 真 Redis + BullMQ 端到端（Codex P1-1）：證「produce 來源 handle → enqueueOcr 入列 → createMedicationOcrWorker
 * 消費 → producer.parse → engine → 結構化/分層 → 加密 artifact」整條資料流【程式面接通】。引擎注入假引擎（免網路）。
 * ⚠️ 正式「來源產生→入列」呼叫者＝BFF/上傳端（backend，非本寫者範圍）；compose env 注入＝Lane-I（禁改主 compose）
 *    ＝integration-owner 殘留。Redis 不可達→self-skip。
 */
const E2E_REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:16379';
// fail-fast 探針：createRedis 為 BullMQ 設 maxRetriesPerRequest:null，連死 port 時 ping 不會 reject，
// 故 race 一個 2s 逾時並強制 disconnect，避免 top-level await 卡住整個測試檔（不可達時應 skip 非 hang）。
const e2eRedisUp = await (async () => {
  const r = createRedis(E2E_REDIS_URL);
  r.on('error', () => {}); // 掛 error 事件處理器：連死 port 時 ioredis 會 emit 'error'(ECONNREFUSED)，未掛會噪音/未處理事件
  const ping = r.ping();
  ping.catch(() => {}); // 消掉「逾時勝出→finally disconnect 使 pending ping 以 Connection is closed late-reject」的 unhandledRejection（控制中樞 Minor）
  try {
    await Promise.race([
      ping,
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error('redis probe timeout')), 2000)),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    r.disconnect();
  }
})();

describe.skipIf(!e2eRedisUp)('地端藥品 OCR 真 Redis 端到端（produce→enqueue→worker）', () => {
  const connection = createRedis(E2E_REDIS_URL);
  connection.on('error', () => {}); // describe body 於 skipIf 跳過時仍會建此連線；掛 error handler 消 ECONNREFUSED 噪音
  afterAll(() => connection.disconnect());

  it('produce→enqueueOcr→createMedicationOcrWorker 消費→加密 artifact；Redis 結果只有 handle＋摘要（無原文）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-e2e-'));
    const queueName = `ocr-e2e-${process.pid}-${Date.now()}`;
    const queue = createQueue(queueName, connection);
    const producer = new LocalSourceHandleProducer(join(dir, 'registry'));
    const engine: LocalOcrEngine = { name: 'local-cpu', async recognize() { return { text: DRUG, confidence: 0.9, blocks: [{ text: DRUG, confidence: 0.9 }] }; } };
    const artifacts = new EncryptedOcrArtifactStore(join(dir, 'artifacts'), Buffer.alloc(32, 7));
    const worker = createMedicationOcrWorker(queueName, connection, producer, engine, 1, artifacts);
    try {
      const src = join(dir, 'rx.png');
      await writeFile(src, Buffer.from('fake-png'));
      const source = await producer.produce(src, { mimeType: 'image/png', ttlMs: 60_000 });
      // 經正式入列路徑（safeJob 驗 handle 64hex/mime/bytes/expiresAt）＝證 producer 產物與 queue 契約相容。
      await enqueueOcr(queue, { jobId: 'e2e-rx-1', tenant: 'tenant-A', source });

      const result: any = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('worker 逾時未完成')), 20_000);
        worker.on('completed', (_job, ret) => { clearTimeout(timer); resolve(ret); });
        worker.on('failed', (_job, err) => { clearTimeout(timer); reject(err ?? new Error('job failed')); });
      });

      expect(result.provider).toBe('local-cpu');
      expect(result.textHandle).toMatch(/^[a-f0-9]{64}$/);
      expect(result.reviewRequired).toBe(true);
      expect(JSON.stringify(result)).not.toContain(DRUG); // 🔴 原文不進 Redis 結果
      expect(await artifacts.get(result.textHandle)).toContain(DRUG); // 敏感內容在加密 artifact
    } finally {
      await worker.close();
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
