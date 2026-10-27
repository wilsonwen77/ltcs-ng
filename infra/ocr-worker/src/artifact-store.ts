import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface OcrArtifactStore {
  put(jobId: string, text: string): Promise<string>;
  get(handle: string): Promise<string>;
  purgeExpired(now?: number): Promise<number>;
}

/** 短效 AES-256-GCM 檔案存放；檔名不含 tenant、病人或 OCR 文字。 */
export class EncryptedOcrArtifactStore implements OcrArtifactStore {
  constructor(
    private readonly directory: string,
    private readonly key: Buffer,
    private readonly ttlMs = 15 * 60 * 1000,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (key.length !== 32) throw new Error('LTCS-OCR-008 artifact key 必須是 32 bytes');
    if (!Number.isInteger(ttlMs) || ttlMs <= 0) throw new Error('LTCS-OCR-009 artifact TTL 無效');
  }

  async put(jobId: string, text: string): Promise<string> {
    if (!jobId || typeof text !== 'string') throw new Error('LTCS-OCR-010 artifact 輸入無效');
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const handle = createHash('sha256').update(`${jobId}\u0000${randomBytes(16).toString('hex')}`).digest('hex');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
    await writeFile(join(this.directory, `${handle}.bin`), payload, { mode: 0o600 });
    return handle;
  }

  async get(handle: string): Promise<string> {
    if (!/^[a-f0-9]{64}$/.test(handle)) throw new Error('LTCS-OCR-011 artifact handle 無效');
    const path = join(this.directory, `${handle}.bin`);
    const info = await stat(path);
    if (this.now() - info.mtimeMs >= this.ttlMs) {
      await rm(path, { force: true });
      throw new Error('LTCS-OCR-017 artifact 已過期');
    }
    const payload = await readFile(path);
    if (payload.length < 28) throw new Error('LTCS-OCR-012 artifact 損毀');
    const decipher = createDecipheriv('aes-256-gcm', this.key, payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8');
  }

  async purgeExpired(now = Date.now()): Promise<number> {
    let removed = 0;
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.bin$/.test(name)) continue;
      const info = await stat(join(this.directory, name));
      if (now - info.mtimeMs >= this.ttlMs) {
        await rm(join(this.directory, name), { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}
