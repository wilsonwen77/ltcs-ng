import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getOccupancyStats } from '../api/statistics';
import StatisticsPage from '../pages/StatisticsPage';

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('getOccupancyStats（機構統計 API）', () => {
  it('解析有效回應；走正式端點 credentials include', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      asOf: '2026-10-31',
      beds: { total: 50, occupied: 45, available: 5 },
      occupancyRate: 0.9,
      byUnit: [{ unit: 'A', total: 10, occupied: 9 }, { unit: '', total: 1, occupied: 1 }],
    })));
    const s = await getOccupancyStats();
    expect(s.beds).toEqual({ total: 50, occupied: 45, available: 5 });
    expect(s.occupancyRate).toBe(0.9);
    expect(s.byUnit).toEqual([{ unit: 'A', total: 10, occupied: 9 }]); // 空 unit 濾除
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/statistics/occupancy'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('缺 available/occupancyRate 時由 total/occupied 推算', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      beds: { total: 80, occupied: 60 },
      byUnit: [],
    })));
    const s = await getOccupancyStats();
    expect(s.beds.available).toBe(20);
    expect(s.occupancyRate).toBeCloseTo(0.75, 5);
  });

  it('HTTP 錯誤丟（頁層退示意值）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    await expect(getOccupancyStats()).rejects.toThrow(/occupancy 503/);
  });
});

describe('StatisticsPage 入住率/床位占用視圖', () => {
  it('後端綠時顯示即時數據', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      asOf: '2026-10-31',
      beds: { total: 50, occupied: 45, available: 5 },
      occupancyRate: 0.9,
      byUnit: [{ unit: '1F', total: 10, occupied: 9 }],
    })));
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('即時').length).toBeGreaterThan(0));
    expect(screen.getAllByText('90').length).toBeGreaterThan(0); // 入住率 90%
    expect(screen.getByText('1F')).toBeTruthy();
  });

  it('後端失敗時退示意值並明確標示（不混充真實）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    render(<StatisticsPage />);
    await waitFor(() => expect(screen.getAllByText('示意資料（待後端統計端點）').length).toBeGreaterThan(0));
    expect(screen.getAllByText('86').length).toBeGreaterThan(0); // SAMPLE 0.858 → 86%
  });
});
