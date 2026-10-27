import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import {
  OcrCloudImageBlockedError,
  OcrRecognitionError,
  type OcrClient,
  type OcrJob,
} from '../src/ocr-client';
import { processOcrJob } from '../src/worker';
import type { OcrArtifactStore } from '../src/artifact-store';

const job: OcrJob = {
  jobId: 'rx-sensitive-1',
  tenant: 'tenant-A',
  source: { kind: 'local-file', mimeType: 'image/jpeg', handle: 'a'.repeat(64), bytes: 10, expiresAt: new Date(Date.now() + 60_000).toISOString() },
};

const artifacts: OcrArtifactStore = {
  put: async () => 'a'.repeat(64),
  get: async () => 'stored',
  purgeExpired: async () => 0,
};

describe('OCR worker retry classification', () => {
  it('turns the cloud-image privacy block into BullMQ UnrecoverableError', async () => {
    const client: OcrClient = {
      provider: 'gemini',
      recognize: vi.fn().mockRejectedValue(new OcrCloudImageBlockedError()),
    };

    await expect(processOcrJob({ data: job }, client, artifacts)).rejects.toBeInstanceOf(UnrecoverableError);
    expect(client.recognize).toHaveBeenCalledTimes(1);
  });

  it('keeps transient recognition errors retryable', async () => {
    const error = new OcrRecognitionError('temporary');
    const client: OcrClient = {
      provider: 'local',
      recognize: vi.fn().mockRejectedValue(error),
    };

    await expect(processOcrJob({ data: job }, client, artifacts)).rejects.toBe(error);
  });

  it('stores OCR text outside BullMQ and returns only an opaque handle', async () => {
    const client: OcrClient = {
      provider: 'local',
      recognize: vi.fn().mockResolvedValue({ jobId: job.jobId, tenant: job.tenant, provider: 'local', text: 'sensitive text' }),
    };
    const put = vi.fn().mockResolvedValue('b'.repeat(64));
    const result = await processOcrJob({ data: job }, client, { put, get: async () => 'sensitive text', purgeExpired: async () => 0 });
    expect(put).toHaveBeenCalledWith(job.jobId, 'sensitive text');
    expect(result).toEqual({ jobId: job.jobId, tenant: job.tenant, provider: 'local', textHandle: 'b'.repeat(64) });
    expect(result).not.toHaveProperty('text');
  });

  it('rejects polluted result metadata before returning to BullMQ', async () => {
    const client: OcrClient = {
      provider: 'local',
      recognize: vi.fn().mockResolvedValue({ jobId: 'other', tenant: 'PHI', provider: 'evil', text: 'sensitive text', confidence: 'PHI' }),
    } as any;
    await expect(processOcrJob({ data: job }, client, artifacts)).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
