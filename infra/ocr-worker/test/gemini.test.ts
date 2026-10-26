import { describe, it, expect, vi } from 'vitest';
import { GeminiOcrClient, FetchLike } from '../src/clients/gemini';
import { InMemoryCostGate } from '../src/cost-gate';
import { OcrJob, OcrNotConfiguredError, OcrCostLimitError, OcrInputTooLargeError } from '../src/ocr-client';

const KEY = 'AIzaSUPER-SECRET-KEY-xxxxxxxxxxxxxxxxxx';
const JOB: OcrJob = {
  jobId: 'j1', tenant: 'tenant-A',
  source: { kind: 'base64', mimeType: 'image/png', data: 'AAAA' },
};
const BASE = 'https://generativelanguage.googleapis.com';

function okFetch(text: string) {
  return vi.fn(async () => ({ ok: true, status: 200, text: async () => text })) as unknown as FetchLike & { mock: any };
}
function client(gate: InMemoryCostGate, fetchFn: FetchLike, apiKey: string | undefined = KEY) {
  return new GeminiOcrClient(
    { apiKey, model: 'gemini-1.5-flash', apiBase: BASE, estCostPerCallUsd: 0.02, maxImageBytes: 10_000_000, maxOutputTokens: 2048, fetchFn },
    gate,
  );
}

describe('GeminiOcrClient（真 adapter；mock HTTP 不實扣）', () => {
  it('allow：有金鑰 + 未超額 → 回辨識文字(含 tenant)、fetch 一次、成本計入', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = okFetch(JSON.stringify({ candidates: [{ content: { parts: [{ text: '病人：測試\n劑量：5mg' }] } }] }));
    const r = await client(gate, fetchFn).recognize(JOB);
    expect(r.provider).toBe('gemini');
    expect(r.tenant).toBe('tenant-A');
    expect(r.text).toContain('劑量：5mg');
    expect((fetchFn as any)).toHaveBeenCalledTimes(1);
    expect(await gate.spent()).toBeCloseTo(0.02, 4);
  });

  it('活證④：金鑰走 header、URL 不含 key', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = okFetch(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x' }] } }] }));
    await client(gate, fetchFn).recognize(JOB);
    const [url, init] = (fetchFn as any).mock.calls[0];
    expect(url).not.toContain(KEY);            // URL 不含金鑰
    expect(url).not.toContain('key=');         // 無 ?key= query
    expect(init.headers['x-goog-api-key']).toBe(KEY);   // 金鑰只在 header
  });

  it('無金鑰 → OcrNotConfiguredError（fail-closed，fetch 未呼叫）', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = okFetch('{}');
    // 直接建構、apiKey 省略（避免 helper 預設參數把顯式 undefined 回填）。
    const c = new GeminiOcrClient({ model: 'gemini-1.5-flash', apiBase: BASE, estCostPerCallUsd: 0.02, maxImageBytes: 10_000_000, maxOutputTokens: 2048, fetchFn }, gate);
    await expect(c.recognize(JOB)).rejects.toBeInstanceOf(OcrNotConfiguredError);
    expect((fetchFn as any)).not.toHaveBeenCalled();
  });

  it('deny：成本已滿 → OcrCostLimitError(LTCS-OCR-003)、絕不外呼（fetch 未呼叫）', async () => {
    const gate = new InMemoryCostGate(20);
    await gate.reserve(20);
    const fetchFn = okFetch('{}');
    const err = await client(gate, fetchFn).recognize(JOB).catch((e) => e);
    expect(err).toBeInstanceOf(OcrCostLimitError);
    expect((err as OcrCostLimitError).code).toBe('LTCS-OCR-003');
    expect((fetchFn as any)).not.toHaveBeenCalled();
  });

  it('活證②：transport 模糊失敗 → 不退款（成本仍計入，推翻舊 C2）', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = vi.fn(async () => { throw new Error(`網路斷線 ${BASE}/v1beta/x`); }) as unknown as FetchLike;
    await expect(client(gate, fetchFn).recognize(JOB)).rejects.toThrow('不退款');
    expect(await gate.spent()).toBeCloseTo(0.02, 4);   // 關鍵：未退回（保守計費）
  });

  it('HTTP 非 ok → 保守不退款、錯誤僅含 status（不含 key）', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = vi.fn(async () => ({ ok: false, status: 403, text: async () => 'x' })) as unknown as FetchLike;
    const err = await client(gate, fetchFn).recognize(JOB).catch((e) => e as Error);
    expect((err as Error).message).toContain('403');
    expect((err as Error).message).not.toContain(KEY);
    expect(await gate.spent()).toBeCloseTo(0.02, 4);   // 不退款
  });

  it('模糊失敗的錯誤訊息不含金鑰', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = vi.fn(async () => { throw new Error(`boom key=${KEY}`); }) as unknown as FetchLike;
    const err = await client(gate, fetchFn).recognize(JOB).catch((e) => e as Error);
    expect((err as Error).message).not.toContain(KEY);  // 不把底層例外(含 key)放進訊息/cause
  });

  it('M4 回歸：兩租戶同名 jobId → 各自計費、不因冪等碰撞漏扣', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = okFetch(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'x' }] } }] }));
    const c = client(gate, fetchFn);
    await c.recognize({ jobId: 'same', tenant: 'tenant-A', source: JOB.source });
    await c.recognize({ jobId: 'same', tenant: 'tenant-B', source: JOB.source });
    expect(await gate.spent()).toBeCloseTo(0.04, 4);   // 兩租戶各計一次（非碰撞漏扣的 0.02）
  });

  it('活證①：圖片超過 maxImageBytes → OcrInputTooLargeError、零外呼、零計費', async () => {
    const gate = new InMemoryCostGate(20);
    const fetchFn = okFetch('{}');
    const c = new GeminiOcrClient(
      { apiKey: KEY, model: 'gemini-1.5-flash', apiBase: BASE, estCostPerCallUsd: 0.02, maxImageBytes: 10, maxOutputTokens: 2048, fetchFn },
      gate,
    );
    const bigJob: OcrJob = { jobId: 'big', tenant: 'tenant-A', source: { kind: 'base64', mimeType: 'image/png', data: 'A'.repeat(100) } };
    await expect(c.recognize(bigJob)).rejects.toBeInstanceOf(OcrInputTooLargeError);
    expect((fetchFn as any)).not.toHaveBeenCalled();   // reserve 前退件、零外呼
    expect(await gate.spent()).toBe(0);                 // 零計費
  });
});
