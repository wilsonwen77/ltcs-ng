import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LocalSourceHandleProducer,
  SourceHandleError,
  SOURCE_MIME_TYPES,
  MAX_SOURCE_BYTES,
  MAX_SOURCE_TTL_MS,
} from '../src/producer/source-handle';
import { MAX_SOURCE_TTL_MS as QUEUE_MAX_SOURCE_TTL_MS } from '../src/queue';

const MARKER = 'SECRET_PATIENT_AB12CD34_原文不得外洩';

async function tmp(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'ltcs-ocr-producer-'));
}

describe('LocalSourceHandleProducer — 來源 handle 產生/解析 + retention（隱私邊界）', () => {
  it('部署邊界：設定 sourceRoot 時只允許掛載來源目錄內檔案', async () => {
    const dir = await tmp();
    try {
      const sourceRoot = join(dir, 'sources');
      const outside = join(dir, 'outside.jpg');
      await mkdir(sourceRoot, { recursive: true });
      await writeFile(outside, 'outside');
      const producer = new LocalSourceHandleProducer(join(dir, 'registry'), undefined, { sourceRoot });
      await expect(producer.produce(outside, { mimeType: 'image/jpeg' })).rejects.toThrow(/LTCS-OCR-027/);
      const inside = join(sourceRoot, 'inside.jpg');
      await writeFile(inside, 'inside');
      const source = await producer.produce(inside, { mimeType: 'image/jpeg' });
      const resolved = await producer.parse(source.handle);
      expect(resolved.realPath).toBe(await realpath(inside));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('安全路徑：sidecar 與 parse 統一使用 canonical path，不回傳可被 symlink 交換的 alias', async (ctx) => {
    const dir = await tmp();
    try {
      const sourceRoot = join(dir, 'sources');
      const target = join(sourceRoot, 'target.jpg');
      const alias = join(sourceRoot, 'alias.jpg');
      const registry = join(dir, 'registry');
      await mkdir(sourceRoot, { recursive: true });
      await writeFile(target, Buffer.from('same-size'));
      try {
        await symlink(target, alias);
      } catch {
        ctx.skip();
        return;
      }
      const producer = new LocalSourceHandleProducer(registry, undefined, { sourceRoot });
      const descriptor = await producer.produce(alias, { mimeType: 'image/jpeg' });
      const canonical = await realpath(target);
      const sidecar = JSON.parse(await readFile(join(registry, `${descriptor.handle}.json`), 'utf8')) as { realPath: string };
      expect(sidecar.realPath).toBe(canonical);
      expect((await producer.parse(descriptor.handle)).realPath).toBe(canonical);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 allow：有效本機來源 → 產生 64hex handle、descriptor 欄位正確、parse 可解析回 metadata', async () => {
    const dir = await tmp();
    const src = join(dir, 'source.jpg');
    try {
      await writeFile(src, Buffer.from(MARKER, 'utf8'));
      let now = 1_700_000_000_000;
      const p = new LocalSourceHandleProducer(join(dir, 'registry'), () => now);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
      expect(d.kind).toBe('local-file');
      expect(d.handle).toMatch(/^[a-f0-9]{64}$/);
      expect(d.mimeType).toBe('image/jpeg');
      expect(d.bytes).toBe(Buffer.byteLength(MARKER, 'utf8'));
      expect(Date.parse(d.expiresAt)).toBe(now + 60_000);
      // descriptor 須通過 queue.ts safeJob 的同等約束（整合就緒）。
      expect(d.bytes).toBeGreaterThan(0);
      expect(d.bytes).toBeLessThanOrEqual(MAX_SOURCE_BYTES);
      expect(Date.parse(d.expiresAt)).toBeLessThanOrEqual(now + MAX_SOURCE_TTL_MS);

      const r = await p.parse(d.handle);
      expect(r.realPath).toBe(await realpath(src));
      expect(r.mimeType).toBe('image/jpeg');
      expect(r.bytes).toBe(d.bytes);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C2 mutation：descriptor / registry sidecar / parse 結果【皆不含原文】（若實作把內容塞進 payload→本案轉紅）', async () => {
    const dir = await tmp();
    const src = join(dir, 'secret.png');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(src, Buffer.from(MARKER, 'utf8'));
      const p = new LocalSourceHandleProducer(regDir, () => 1_700_000_000_000);
      const d = await p.produce(src, { mimeType: 'image/png', ttlMs: 60_000 });

      // 回傳值無原文
      expect(JSON.stringify(d)).not.toContain(MARKER);
      // registry sidecar 原始位元組無原文（只有 metadata）；也不得是 base64 變形外洩
      const sidecarRaw = await readFile(join(regDir, `${d.handle}.json`), 'utf8');
      const b64 = Buffer.from(MARKER, 'utf8').toString('base64');
      expect(sidecarRaw).not.toContain(MARKER);
      expect(sidecarRaw).not.toContain(b64);
      expect(JSON.stringify(d)).not.toContain(b64);
      expect(sidecarRaw).toContain('image/png'); // 確實是 metadata，不是空檔
      // parse 結果無原文
      const r = await p.parse(d.handle);
      expect(JSON.stringify(r)).not.toContain(MARKER);
      // 更穩的反外洩（Codex 建議）：鎖定 descriptor/sidecar【欄位白名單】——任何新增 payload 欄位（不論何種編碼變形）
      // 直接讓本案轉紅，不必逐一列舉 base64/hex/percent 等編碼。
      expect(Object.keys(d).sort()).toEqual(['bytes', 'expiresAt', 'handle', 'kind', 'mimeType']);
      expect(Object.keys(JSON.parse(sidecarRaw)).sort()).toEqual(['bytes', 'expiresAt', 'mimeType', 'realPath']);
      expect(Object.keys(r).sort()).toEqual(['bytes', 'close', 'enginePath', 'expiresAt', 'handle', 'mimeType', 'realPath']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：來源檔不存在 → fail-closed LTCS-OCR-020', async () => {
    const dir = await tmp();
    try {
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.produce(join(dir, 'nope.jpg'), { mimeType: 'image/jpeg' })).rejects.toThrow(/LTCS-OCR-020/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：MIME 不在白名單 → LTCS-OCR-021', async () => {
    const dir = await tmp();
    const src = join(dir, 'x.gif');
    try {
      await writeFile(src, Buffer.from('gif'));
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.produce(src, { mimeType: 'image/gif' })).rejects.toThrow(/LTCS-OCR-021/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：空檔（0 bytes）與超過 7MB 皆 LTCS-OCR-022', async () => {
    const dir = await tmp();
    const empty = join(dir, 'empty.pdf');
    const big = join(dir, 'big.pdf');
    try {
      await writeFile(empty, Buffer.alloc(0));
      await writeFile(big, Buffer.alloc(MAX_SOURCE_BYTES + 1));
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.produce(empty, { mimeType: 'application/pdf' })).rejects.toThrow(/LTCS-OCR-022/);
      await expect(p.produce(big, { mimeType: 'application/pdf' })).rejects.toThrow(/LTCS-OCR-022/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：TTL 無效（0、負、> 上限）→ LTCS-OCR-023', async () => {
    const dir = await tmp();
    const src = join(dir, 's.webp');
    try {
      await writeFile(src, Buffer.from('webp'));
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.produce(src, { mimeType: 'image/webp', ttlMs: 0 })).rejects.toThrow(/LTCS-OCR-023/);
      await expect(p.produce(src, { mimeType: 'image/webp', ttlMs: -1 })).rejects.toThrow(/LTCS-OCR-023/);
      await expect(p.produce(src, { mimeType: 'image/webp', ttlMs: MAX_SOURCE_TTL_MS + 1 })).rejects.toThrow(/LTCS-OCR-023/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：parse handle 格式錯誤 / 未知 handle → LTCS-OCR-024', async () => {
    const dir = await tmp();
    try {
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.parse('not-hex')).rejects.toThrow(/LTCS-OCR-024/);
      await expect(p.parse('a'.repeat(64))).rejects.toThrow(/LTCS-OCR-024/); // 格式對但無對應
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retention deny：parse 時已過 TTL → LTCS-OCR-025 並清除 sidecar', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(src, Buffer.from('x'));
      let now = 1_700_000_000_000;
      const p = new LocalSourceHandleProducer(regDir, () => now);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 1000 });
      now += 1000; // 到期（>=）
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-025/);
      // sidecar 已清
      await expect(readFile(join(regDir, `${d.handle}.json`), 'utf8')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fail-closed：parse 時來源檔已被刪 → LTCS-OCR-020 並清 sidecar', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(src, Buffer.from('x'));
      const p = new LocalSourceHandleProducer(regDir, () => 1_700_000_000_000);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
      await rm(src, { force: true }); // 消費時點來源消失
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-020/);
      await expect(readFile(join(regDir, `${d.handle}.json`), 'utf8')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retention：purgeExpired 清掉已過期 sidecar、保留未過期', async () => {
    const dir = await tmp();
    const a = join(dir, 'a.jpg');
    const b = join(dir, 'b.jpg');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(a, Buffer.from('a'));
      await writeFile(b, Buffer.from('b'));
      let now = 1_700_000_000_000;
      const p = new LocalSourceHandleProducer(regDir, () => now);
      const short = await p.produce(a, { mimeType: 'image/jpeg', ttlMs: 1000 });
      const long = await p.produce(b, { mimeType: 'image/jpeg', ttlMs: 10 * 60_000 });
      now += 2000; // short 過期、long 未過
      expect(await p.purgeExpired(now)).toBe(1);
      await expect(p.parse(short.handle)).rejects.toThrow(/LTCS-OCR-024/); // sidecar 已被清＝未知 handle
      const r = await p.parse(long.handle); // long 仍在
      expect(r.handle).toBe(long.handle);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('C1 deny：來源是目錄（非一般檔）→ LTCS-OCR-020', async () => {
    const dir = await tmp();
    try {
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      await expect(p.produce(dir, { mimeType: 'image/jpeg' })).rejects.toThrow(/LTCS-OCR-020/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fail-closed（Codex M1）：parse 時來源被【替換成不同大小】→ LTCS-OCR-022（偵測替換）', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    try {
      await writeFile(src, Buffer.from('original-12-bytes', 'utf8'));
      const p = new LocalSourceHandleProducer(join(dir, 'registry'), () => 1_700_000_000_000);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
      await writeFile(src, Buffer.from('DIFFERENT-size-content-now-longer', 'utf8')); // 大小改變
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-022/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retention（Codex M2）：sidecar 被竄改成遠未來（超 15min 上限）→ parse 拒 LTCS-OCR-025、purgeExpired 清除', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(src, Buffer.from('x'));
      const now = 1_700_000_000_000;
      const p = new LocalSourceHandleProducer(regDir, () => now);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
      // 竄改 sidecar expiresAt 成一年後（遠超 15min 上限）。
      const scPath = join(regDir, `${d.handle}.json`);
      const sc = JSON.parse(await readFile(scPath, 'utf8'));
      sc.expiresAt = new Date(now + 365 * 24 * 60 * 60 * 1000).toISOString();
      await writeFile(scPath, JSON.stringify(sc));
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-025/);
      // 再寫一次（parse 已清掉），用 purgeExpired 驗也會清遠未來
      await writeFile(scPath, JSON.stringify(sc));
      expect(await p.purgeExpired(now)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retention（Codex M2）：purgeExpired 清除結構損毀（缺欄位）但日期合法的 sidecar', async () => {
    const dir = await tmp();
    const regDir = join(dir, 'registry');
    try {
      const p = new LocalSourceHandleProducer(regDir, () => 1_700_000_000_000);
      await p.purgeExpired(); // 建目錄
      // 手寫一個「日期合法未過期、但缺 realPath/mimeType/bytes」的 sidecar。
      const bad = join(regDir, `${'b'.repeat(64)}.json`);
      await writeFile(bad, JSON.stringify({ expiresAt: new Date(1_700_000_000_000 + 60_000).toISOString() }));
      expect(await p.purgeExpired(1_700_000_000_000)).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('fail-closed（Codex M1，POSIX）：parse 時來源不可讀（chmod 000）→ LTCS-OCR-020', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    try {
      await writeFile(src, Buffer.from('secret'));
      const p = new LocalSourceHandleProducer(join(dir, 'registry'), () => 1_700_000_000_000);
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 });
      const { chmod } = await import('node:fs/promises');
      await chmod(src, 0o000);
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-020/);
      await chmod(src, 0o600); // 還原以便清理
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fail-closed（Codex r2 Major 3）：chmod 收緊失敗（注入）→ produce 轉 LTCS-OCR-026、不假成功', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    try {
      await writeFile(src, Buffer.from('x'));
      const throwingChmod = async () => {
        throw new Error('EPERM chmod denied (injected)');
      };
      const p = new LocalSourceHandleProducer(join(dir, 'registry'), () => 1_700_000_000_000, { chmod: throwingChmod });
      await expect(p.produce(src, { mimeType: 'image/jpeg', ttlMs: 60_000 })).rejects.toThrow(/LTCS-OCR-026/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('retention 邊界（Codex r2 測試債）：expiresAt == now+15min 保留、+1ms 清除', async () => {
    const dir = await tmp();
    const src = join(dir, 's.jpg');
    const regDir = join(dir, 'registry');
    try {
      await writeFile(src, Buffer.from('x'));
      const now = 1_700_000_000_000;
      const p = new LocalSourceHandleProducer(regDir, () => now);
      // == 上限：ttlMs = MAX → expires == now+MAX，parse 在同一 now 應保留（≤ 含端點）。
      const d = await p.produce(src, { mimeType: 'image/jpeg', ttlMs: MAX_SOURCE_TTL_MS });
      const r = await p.parse(d.handle);
      expect(r.handle).toBe(d.handle);
      // 上限 +1ms：竄改 sidecar → parse 拒 025。
      const scPath = join(regDir, `${d.handle}.json`);
      const sc = JSON.parse(await readFile(scPath, 'utf8'));
      sc.expiresAt = new Date(now + MAX_SOURCE_TTL_MS + 1).toISOString();
      await writeFile(scPath, JSON.stringify(sc));
      await expect(p.parse(d.handle)).rejects.toThrow(/LTCS-OCR-025/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('一致性：producer 的 MAX_SOURCE_TTL_MS 與 queue.ts 相同（防白名單/TTL 漂移）', () => {
    expect(MAX_SOURCE_TTL_MS).toBe(QUEUE_MAX_SOURCE_TTL_MS);
    expect([...SOURCE_MIME_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
  });

  it('SourceHandleError 帶 code 欄位（稽核）', async () => {
    const dir = await tmp();
    try {
      const p = new LocalSourceHandleProducer(join(dir, 'registry'));
      const err = await p.parse('zz').catch((e) => e);
      expect(err).toBeInstanceOf(SourceHandleError);
      expect((err as SourceHandleError).code).toBe('LTCS-OCR-024');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
