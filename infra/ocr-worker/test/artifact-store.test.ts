import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EncryptedOcrArtifactStore } from '../src/artifact-store';

describe('EncryptedOcrArtifactStore', () => {
  it('encrypts text, reads it back, and purges expired artifacts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltcs-ocr-artifact-'));
    try {
      const store = new EncryptedOcrArtifactStore(dir, Buffer.alloc(32, 7), 10);
      const handle = await store.put('job-1', '敏感 OCR 原文');
      expect(handle).toMatch(/^[a-f0-9]{64}$/);
      expect(await store.get(handle)).toBe('敏感 OCR 原文');
      expect(await store.purgeExpired(Date.now() + 11)).toBe(1);
      await expect(store.get(handle)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
