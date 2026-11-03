// 四包錢計價試算：computeEstimate 純函式（額度內/超額/低收/待核對碼）＋ estimateBilling（本地/live/PROD fail-closed）；
// 頁面加入服務碼→試算→顯示用量/自付/剩餘。🔴 純試算——無任何送件/申報動作鈕。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { computeEstimate, type EstimateInput } from '../api/chargeEstimate';
import { OFFICIAL_RATES_MOCK } from '../data/chargeReferenceMock';
import ChargeEstimatePage from '../pages/ChargeEstimatePage';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const prices = new Map<string, number>([['BA01', 260], ['BB01', 675]]);

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function loadApi(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/chargeEstimate');
}

describe('computeEstimate 純函式', () => {
  it('額度內（一般戶 level4）：自付＝用量×16%、政府補助其餘、無超額、剩餘正確', () => {
    const input: EstimateInput = { cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 20 }] };
    const r = computeEstimate(input, OFFICIAL_RATES_MOCK, prices);
    expect(r.usedAmount).toBe(5200); // 260×20
    expect(r.monthlyQuota).toBe(18580);
    expect(r.copayRatio).toBe(0.16);
    expect(r.copayAmount).toBe(832); // round(5200×0.16)
    expect(r.govSubsidy).toBe(4368);
    expect(r.overQuotaSelfPay).toBe(0);
    expect(r.totalSelfPay).toBe(832);
    expect(r.remainingQuota).toBe(13380);
  });

  it('超額（一般戶 level2 額度10020）：超額部分 100% 自費', () => {
    const input: EstimateInput = { cmsLevel: 2, householdType: 'general', items: [{ code: 'BB01', quantity: 20 }] };
    const r = computeEstimate(input, OFFICIAL_RATES_MOCK, prices);
    expect(r.usedAmount).toBe(13500); // 675×20
    expect(r.withinQuotaAmount).toBe(10020);
    expect(r.overQuotaAmount).toBe(3480);
    expect(r.copayAmount).toBe(Math.round(10020 * 0.16)); // 1603
    expect(r.overQuotaSelfPay).toBe(3480);
    expect(r.totalSelfPay).toBe(Math.round(10020 * 0.16) + 3480);
    expect(r.remainingQuota).toBe(0);
  });

  it('低收入戶：部分負擔比率 0 → 額度內自付 0', () => {
    const input: EstimateInput = { cmsLevel: 4, householdType: 'low', items: [{ code: 'BA01', quantity: 10 }] };
    const r = computeEstimate(input, OFFICIAL_RATES_MOCK, prices);
    expect(r.copayRatio).toBe(0);
    expect(r.copayAmount).toBe(0);
    expect(r.totalSelfPay).toBe(0);
  });

  it('🔴 待核對碼（無單價）：標 pending、不計入用量', () => {
    const input: EstimateInput = { cmsLevel: 4, householdType: 'general', items: [{ code: 'EA01', quantity: 5 }] };
    const r = computeEstimate(input, OFFICIAL_RATES_MOCK, prices);
    expect(r.lines[0].pending).toBe(true);
    expect(r.lines[0].subtotal).toBeNull();
    expect(r.usedAmount).toBe(0);
    expect(r.hasPending).toBe(true);
  });
});

describe('estimateBilling', () => {
  it('DEV 後端不可用 → 本地試算（lastSource=mock、用量/自付正確）', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const r = await api.estimateBilling({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 20 }] });
    expect(api.lastSource).toBe('mock');
    expect(r.usedAmount).toBe(5200);
    expect(r.copayAmount).toBe(832);
    expect(r.remainingQuota).toBe(13380);
  });

  it('live：後端回試算 → 解析並標 lastSource=live', async () => {
    const api = await loadApi({ PROD: false });
    const backend = {
      source: 'be', effectiveFrom: '2025-09-01', cmsLevel: 4, householdType: 'general',
      monthlyQuota: 18580, copayRatio: 0.16,
      lines: [{ code: 'BA01', quantity: 20, unitPrice: 260, subtotal: 5200, pending: false }],
      usedAmount: 5200, withinQuotaAmount: 5200, overQuotaAmount: 0,
      copayAmount: 832, govSubsidy: 4368, overQuotaSelfPay: 0, totalSelfPay: 832, remainingQuota: 13380,
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(backend)));
    const r = await api.estimateBilling({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 20 }] });
    expect(api.lastSource).toBe('live');
    expect(r.totalSelfPay).toBe(832);
    expect(r.remainingQuota).toBe(13380);
  });

  it('PROD + 後端失敗 → 拋錯（fail-closed，不退本地）', async () => {
    const api = await loadApi({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(api.estimateBilling({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 1 }] })).rejects.toThrow();
  });
});

describe('ChargeEstimatePage 渲染', () => {
  function renderPage() {
    return render(<MemoryRouter><ChargeEstimatePage /></MemoryRouter>);
  }

  it('加入 BA01×20 → 試算 → 顯示用量/自付/剩餘（後端未連線本地試算）；無送件/申報動作鈕', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    renderPage();
    expect(await screen.findByRole('heading', { name: '四包錢計價試算', level: 1 })).toBeTruthy();
    // 碼表載入後下拉含 BA01
    await waitFor(() => expect(screen.getByLabelText('服務給付碼')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('服務給付碼'), { target: { value: 'BA01' } });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /加入/ }));
    fireEvent.click(screen.getByRole('button', { name: '試算' }));
    await waitFor(() => expect(screen.getByText('本月用量')).toBeTruthy());
    expect(screen.getAllByText('5,200 元').length).toBeGreaterThan(0); // 明細小計＋本月用量
    expect(screen.getAllByText('832 元').length).toBeGreaterThan(0); // 額度內自付＝自付合計（本例超額0）
    expect(screen.getByText('13,380 元')).toBeTruthy(); // 剩餘額度
    expect(screen.getByText('本地試算（後端未連線）')).toBeTruthy();
    // 🔴 無任何按鈕帶送件/申報/扣額
    for (const btn of screen.getAllByRole('button')) {
      expect(btn.textContent ?? '').not.toMatch(/申報|送件|扣額/);
    }
  });
});
