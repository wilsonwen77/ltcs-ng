import { describe, expect, it, vi } from 'vitest';
import { GeminiOcrClient, FetchLike } from '../src/clients/gemini';
import { InMemoryCostGate } from '../src/cost-gate';

describe('Gemini medical-image privacy boundary', () => {
  it('blocks a prescription image before network or cost reservation', async () => {
    const fetchFn: FetchLike = vi.fn();
    const gate = new InMemoryCostGate(20);
    const client = new GeminiOcrClient({
      apiKey: 'SECRET', model: 'gemini-test', apiBase: 'https://generativelanguage.googleapis.com',
      estCostPerCallUsd: 0.02, maxImageBytes: 10_000_000, maxOutputTokens: 2048, fetchFn,
    }, gate);

    await expect(client.recognize({
      jobId: 'rx-1', tenant: 'tenant-A',
      source: { kind: 'base64', mimeType: 'image/jpeg', data: 'sensitive-prescription-image' },
    })).rejects.toMatchObject({ code: 'LTCS-OCR-007' });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await gate.spent()).toBe(0);
  });

  it('also blocks direct construction with a URI source', async () => {
    const client = new GeminiOcrClient({
      apiKey: 'SECRET', model: 'gemini-test', apiBase: 'https://generativelanguage.googleapis.com',
      estCostPerCallUsd: 0.02, maxImageBytes: 10_000_000, maxOutputTokens: 2048,
    }, new InMemoryCostGate(20));
    await expect(client.recognize({
      jobId: 'rx-2', tenant: 'tenant-A', source: { kind: 'uri', mimeType: 'image/png', uri: 'local://rx.png' },
    })).rejects.toMatchObject({ code: 'LTCS-OCR-007' });
  });
});
