import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFallStatsMonthly } from '../api/fallStats';
import { getWoundStatsMonthly } from '../api/woundStats';
import { getServiceStatsMonthly } from '../api/serviceStats';
import StatisticsPage from '../pages/StatisticsPage';

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

const err503 = () => response({}, false, 503);

/** 依 URL 分流 fall/wound/service-stats（mount 同時打）；未提供者預設 503→頁層退示意。 */
function routedStats(fall: () => Response, wound: () => Response, service: () => Response = err503) {
  vi.stubGlobal('fetch', vi.fn((input: unknown) => {
    const url = String(input);
    if (url.includes('/fall-stats/monthly')) return Promise.resolve(fall());
    if (url.includes('/wound-stats/monthly')) return Promise.resolve(wound());
    if (url.includes('/service-stats/monthly')) return Promise.resolve(service());
    return Promise.reject(new Error(`unexpected ${url}`));
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('getFallStatsMonthly / getWoundStatsMonthly（評鑑月統計 API，p0b 定稿形狀）', () => {
  it('fall：byInjuryLevel{none,minor,major}＋uniquePatients；avgPerPatient null 保留', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      month: '2026-10', asOf: '2026-10-31', total: 3,
      byInjuryLevel: { none: 1, minor: 1, major: 1 }, uniquePatients: 3, avgPerPatient: null,
    })));
    const s = await getFallStatsMonthly('2026-10');
    expect(s.total).toBe(3);
    expect(s.byInjuryLevel).toEqual({ none: 1, minor: 1, major: 1 });
    expect(s.uniquePatients).toBe(3);
    expect(s.avgPerPatient).toBeNull(); // 0 住民→null，不誤算 0
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/fall-stats/monthly?month=2026-10'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('wound：byStage 七鍵動態解析（只收數值）、uniquePatients、HTTP 錯誤丟', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      month: '2026-10', total: 4,
      byStage: { 'stage-1': 1, 'stage-2': 1, unstageable: 1, 'deep-tissue-injury': 1, bad: 'x' },
      uniquePatients: 3, avgPerPatient: 1.3,
    })));
    const s = await getWoundStatsMonthly('2026-10');
    expect(s.byStage).toEqual({ 'stage-1': 1, 'stage-2': 1, unstageable: 1, 'deep-tissue-injury': 1 }); // 非數值 bad 濾除
    expect(s.uniquePatients).toBe(3);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    await expect(getWoundStatsMonthly('2026-10')).rejects.toThrow(/wound-stats: monthly 503/);
  });

  it('fall：HTTP 錯誤丟', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 500)));
    await expect(getFallStatsMonthly('2026-10')).rejects.toThrow(/fall-stats: monthly 500/);
  });

  it('service：byActivity 動態解析（只收數值）、distinctPatients、HTTP 錯誤丟', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      month: '2026-10', asOf: '2026-10-31', total: 12,
      byActivity: { bathing: 5, feeding: 7, weird: 'x' }, distinctPatients: 4,
    })));
    const s = await getServiceStatsMonthly('2026-10');
    expect(s.total).toBe(12);
    expect(s.byActivity).toEqual({ bathing: 5, feeding: 7 }); // 非數值 weird 濾除
    expect(s.distinctPatients).toBe(4);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/service-stats/monthly?month=2026-10'),
      expect.objectContaining({ credentials: 'include' }),
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 400)));
    await expect(getServiceStatsMonthly('bad')).rejects.toThrow(/service-stats: monthly 400/);
  });
});

describe('StatisticsPage 評鑑視圖＋入住率佔位', () => {
  it('入住率一律顯示佔位卡（暫不真接、不做死碼 mock）', () => {
    routedStats(() => response({}, false, 503), () => response({}, false, 503));
    render(<StatisticsPage />);
    expect(screen.getByText(/待床數普查/)).toBeTruthy();
  });

  it('後端綠：跌倒/壓瘡顯示即時數據（分期顯中文標籤）', async () => {
    routedStats(
      () => response({ month: '2026-10', total: 3, byInjuryLevel: { none: 1, minor: 1, major: 1 }, uniquePatients: 3, avgPerPatient: 1 }),
      () => response({ month: '2026-10', total: 2, byStage: { 'stage-1': 1, 'stage-2': 1 }, uniquePatients: 2, avgPerPatient: 1 }),
    );
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('即時').length).toBeGreaterThan(0));
    expect(screen.getByText('第一期')).toBeTruthy(); // stage-1 → 中文標籤
    expect(screen.getAllByText('3').length).toBeGreaterThan(0); // fall total
  });

  it('後端綠：服務量顯示即時數據＋活動中文標籤', async () => {
    routedStats(
      () => response({ month: '2026-10', total: 1, byInjuryLevel: { none: 1, minor: 0, major: 0 }, uniquePatients: 1, avgPerPatient: 1 }),
      () => response({ month: '2026-10', total: 0, byStage: {}, uniquePatients: 0, avgPerPatient: null }),
      () => response({ month: '2026-10', total: 12, byActivity: { bathing: 5, feeding: 7 }, distinctPatients: 4 }),
    );
    render(<StatisticsPage />);
    expect(await screen.findByText('沐浴')).toBeTruthy(); // bathing → 中文
    expect(screen.getByText('餵食')).toBeTruthy(); // feeding → 中文
    expect(screen.getAllByText('12').length).toBeGreaterThan(0); // service total
  });

  it('avgPerPatient null → 顯示「—」不誤算', async () => {
    routedStats(
      () => response({ month: '2026-10', total: 0, byInjuryLevel: { none: 0, minor: 0, major: 0 }, uniquePatients: 0, avgPerPatient: null }),
      () => response({ month: '2026-10', total: 0, byStage: {}, uniquePatients: 0, avgPerPatient: null }),
    );
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('即時').length).toBeGreaterThan(0));
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('後端失敗：退示意值並明標（不混充真實）', async () => {
    routedStats(() => response({}, false, 503), () => response({}, false, 503));
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('示意資料（待後端統計端點）').length).toBeGreaterThan(0));
    expect(screen.getAllByText('7').length).toBeGreaterThan(0); // FALL_SAMPLE total
    expect(screen.getAllByText('5').length).toBeGreaterThan(0); // WOUND_SAMPLE total
  });
});
