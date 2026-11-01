import { describe, expect, it, vi } from 'vitest';
import { enqueuePharmacistLocalFile } from '../api/pharmacistLocalAgent';

describe('pharmacist local OCR agent bridge', () => {
  it('fail-closes when local agent is not configured', async () => {
    await expect(enqueuePharmacistLocalFile(new File(['x'], 'paper.jpg', { type: 'image/jpeg' }), '其他紙本')).rejects.toThrow('未設定');
  });
  it('never accepts an unsafe agent receipt', async () => {
    vi.stubEnv('VITE_OCR_LOCAL_AGENT_URL', 'http://127.0.0.1:4317');
    vi.resetModules();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ status: 'queued', externalProvider: 'gemini', fhirWrite: 'written' }), { status: 200 }));
    const { enqueuePharmacistLocalFile: enqueue } = await import('../api/pharmacistLocalAgent');
    await expect(enqueue(new File(['x'], 'paper.jpg', { type: 'image/jpeg' }), '其他紙本')).rejects.toThrow('不安全');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({ headers: { 'Content-Type': 'image/jpeg', 'X-LTCS-Document-Type': 'other' } });
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });
});
