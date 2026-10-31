import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFallStatsMonthly } from '../api/fallStats';
import { getWoundStatsMonthly } from '../api/woundStats';
import StatisticsPage from '../pages/StatisticsPage';

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

/** 依 URL 分流 fall-stats / wound-stats（兩者 mount 同時打）；其餘丟。 */
function routedStats(fall: () => Response, wound: () => Response) {
  vi.stubGlobal('fetch', vi.fn((input: unknown) => {
    const url = String(input);
    if (url.includes('/fall-stats/monthly')) return Promise.resolve(fall());
    if (url.includes('/wound-stats/monthly')) return Promise.resolve(wound());
    return Promise.reject(new Error(`unexpected ${url}`));
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('getFallStatsMonthly / getWoundStatsMonthly（評鑑月統計 API）', () => {
  it('fall：解析有效回應、走 /fall-stats/monthly credentials include', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      month: '2026-10', asOf: '2026-10-31', total: 3,
      byInjury: { none: 1, minor: 1, severe: 1 }, distinctPatients: 3, avgPerPatient: 1,
    })));
    const s = await getFallStatsMonthly('2026-10');
    expect(s.total).toBe(3);
    expect(s.byInjury).toEqual({ none: 1, minor: 1, severe: 1 });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/fall-stats/monthly?month=2026-10'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('wound：動態解析 byStage（只收數值）、HTTP 錯誤丟', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      month: '2026-10', total: 2, byStage: { stage1: 1, stage2: 1, bad: 'x' }, distinctPatients: 2, avgPerPatient: 1,
    })));
    const s = await getWoundStatsMonthly('2026-10');
    expect(s.byStage).toEqual({ stage1: 1, stage2: 1 }); // 非數值 bad 濾除
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    await expect(getWoundStatsMonthly('2026-10')).rejects.toThrow(/wound-stats: monthly 503/);
  });

  it('fall：HTTP 錯誤丟', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 500)));
    await expect(getFallStatsMonthly('2026-10')).rejects.toThrow(/fall-stats: monthly 500/);
  });
});

describe('StatisticsPage 評鑑視圖＋入住率佔位', () => {
  it('入住率一律顯示佔位卡（暫不真接、不做死碼 mock）', async () => {
    routedStats(() => response({}, false, 503), () => response({}, false, 503));
    render(<StatisticsPage />);
    expect(screen.getByText(/待床數普查/)).toBeTruthy();
  });

  it('後端綠：跌倒/壓瘡顯示即時數據', async () => {
    routedStats(
      () => response({ month: '2026-10', total: 3, byInjury: { none: 1, minor: 1, severe: 1 }, distinctPatients: 3, avgPerPatient: 1 }),
      () => response({ month: '2026-10', total: 2, byStage: { stage1: 1, stage2: 1 }, distinctPatients: 2, avgPerPatient: 1 }),
    );
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('即時').length).toBeGreaterThan(0));
    expect(screen.getByText('stage1')).toBeTruthy();
    expect(screen.getAllByText('3').length).toBeGreaterThan(0); // fall total
  });

  it('後端失敗：退示意值並明標（不混充真實）', async () => {
    routedStats(() => response({}, false, 503), () => response({}, false, 503));
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('示意資料（待後端統計端點）').length).toBeGreaterThan(0));
    expect(screen.getAllByText('7').length).toBeGreaterThan(0); // FALL_SAMPLE total
    expect(screen.getAllByText('5').length).toBeGreaterThan(0); // WOUND_SAMPLE total
  });
});
