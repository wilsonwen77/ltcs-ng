// 規範即時查詢：api 解析/過濾/搜尋/mock fail-closed；頁面雙分頁渲染＋搜尋＋費率區塊；
// 🔴 純查詢顯示——pending 項顯示「待官方逐格核對」、頁面無任何計價/申報動作。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { getOfficialRates, listChargeCodes } from '../api/chargeReference';
import { CHARGE_CODES_MOCK, OFFICIAL_RATES_MOCK } from '../data/chargeReferenceMock';
import ChargeReferencePage from '../pages/ChargeReferencePage';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

/** 依 URL 路由：/charge-codes → charge，/official-rates → rates。 */
function routedFetch(charge: unknown, rates: unknown) {
  return vi.fn((url: string) => {
    if (String(url).includes('/charge-codes')) return Promise.resolve(jsonResponse(charge));
    if (String(url).includes('/official-rates')) return Promise.resolve(jsonResponse(rates));
    return Promise.reject(new Error(`unexpected url ${url}`));
  });
}

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function loadApi(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/chargeReference');
}

describe('chargeReference api', () => {
  it('listChargeCodes：解析＋依碼排序＋濾掉型別不符列＋帶 pendingReview', async () => {
    const body = {
      source: 's', effectiveFrom: '2025-09-01', pendingReview: ['BB07', 1, 'EA01'],
      entries: [
        { code: 'GA09', unitPrice: 770, remoteIslandPrice: 925 },
        { code: 'BA01', unitPrice: 260, remoteIslandPrice: 310 },
        { code: 'BAD', unitPrice: '濫', remoteIslandPrice: 1 }, // 型別不符 → 濾掉
      ],
    };
    const fetchSpy = routedFetch(body, OFFICIAL_RATES_MOCK);
    vi.stubGlobal('fetch', fetchSpy);
    const res = await listChargeCodes();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/charge-codes$/);
    expect(res.entries.map((r) => r.code)).toEqual(['BA01', 'GA09']); // 排序＋壞列已濾
    expect(res.pendingReview).toEqual(['BB07', 'EA01']); // 非字串濾掉
  });

  it('getOfficialRates：解析並標 lastSource=live', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', routedFetch(CHARGE_CODES_MOCK, OFFICIAL_RATES_MOCK));
    const r = await api.getOfficialRates();
    expect(api.lastSource).toBe('live');
    expect(r.cmsMonthlyQuota['2']).toBe(10020);
    expect(r.copayRatio.assistiveDevice.type3).toBe(0.3);
  });

  it('PROD + 後端失敗 → 兩端皆拋錯（fail-closed，不退 mock）', async () => {
    const api = await loadApi({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(api.listChargeCodes()).rejects.toThrow();
    await expect(api.getOfficialRates()).rejects.toThrow();
  });

  it('反向對照：DEV 後端不可用 → 退示範參考值（lastSource=mock、含 GA 碼）', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const res = await api.listChargeCodes();
    expect(api.lastSource).toBe('mock');
    expect(res.entries.some((r) => r.code === 'GA09')).toBe(true);
    const rates = await api.getOfficialRates();
    expect(api.lastSource).toBe('mock');
    expect(rates.foreignCaregiverQuotaRatio).toBe(0.3);
  });

  it('🔴 示範資料本身不含金額計算/申報語彙', () => {
    const serialized = JSON.stringify(CHARGE_CODES_MOCK) + JSON.stringify(OFFICIAL_RATES_MOCK);
    expect(serialized).not.toMatch(/申報|計算金額|小計|總額|應付|請款/);
  });
});

describe('ChargeReferencePage 渲染', () => {
  function renderPage() {
    return render(<MemoryRouter><ChargeReferencePage /></MemoryRouter>);
  }

  it('後端不可用 → 示範標記＋給付碼查詢；搜尋 GA 僅列 GA 碼', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    renderPage();
    expect(await screen.findByRole('heading', { name: '長照給付碼表／費率即時查詢', level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('示範資料（後端未連線）')).toBeTruthy());
    // 預設在「給付碼查詢」分頁、表格可見 BA01
    await waitFor(() => expect(screen.getByText('BA01')).toBeTruthy());
    // 搜尋 GA → 只剩 GA 開頭碼，BA01 消失
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'GA' } });
    await waitFor(() => expect(screen.queryByText('BA01')).toBeNull());
    expect(screen.getByText('GA09')).toBeTruthy();
  });

  it('切到「費率速查」→ 顯示 CMS 等級額度＋部分負擔百分比；無計價/申報動作鈕', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: /費率速查/ }));
    await waitFor(() => expect(screen.getByText('第 2 級')).toBeTruthy());
    expect(screen.getByText('10,020 元')).toBeTruthy(); // 純顯示，非計算
    expect(screen.getAllByText('16%').length).toBeGreaterThan(0); // 部分負擔比率顯示
    expect(screen.getAllByText('30%').length).toBeGreaterThan(0); // 外籍30% 與輔具第三類皆顯示
    // 🔴 無任何按鈕帶「申報/計算/試算/扣額」動作
    for (const btn of screen.getAllByRole('tab').concat(screen.queryAllByRole('button'))) {
      expect(btn.textContent ?? '').not.toMatch(/申報|計算|試算|扣額/);
    }
  });

  it('🔴 live：費率含 null 項 → 顯示「待官方逐格核對」而非臆造數字', async () => {
    const ratesWithNull = {
      ...OFFICIAL_RATES_MOCK,
      respiteAnnualQuota: { level2to6: 32340, level7to8: null },
    };
    vi.stubGlobal('fetch', routedFetch(CHARGE_CODES_MOCK, ratesWithNull));
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: /費率速查/ }));
    const respiteCard = (await screen.findByText('喘息服務年度上限（第4包）')).closest('section') as HTMLElement;
    await waitFor(() => expect(within(respiteCard).getByText('待官方逐格核對')).toBeTruthy());
  });
});
