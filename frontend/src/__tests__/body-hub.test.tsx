// bodyHub 健康中樞：api 覆寫/mock fail-closed/去敏守衛；頁面八系統渲染＋示範標記＋無送件/申報動作。
// 🔴 純顯示總覽——頁面無任何計價/試算/送件/申報按鈕；示範維度標「示範」。
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { overlayMeasured, type BodyHubData } from '../api/bodyHub';
import { BODY_HUB_MOCK } from '../data/bodyHubMock';
import type { VitalType } from '../api/vitalSign';
import BodyHubPage from '../pages/BodyHubPage';

function clone(): BodyHubData {
  return {
    systems: BODY_HUB_MOCK.systems.map((s) => ({
      ...s, anchor: { ...s.anchor },
      metrics: s.metrics.map((m) => ({ ...m, trend: m.trend ? [...m.trend] : undefined })),
    })),
  };
}

/** 一筆 spo2 Observation（LOINC 59408-5）。 */
function spo2Obs(id: string, value: number, when: string) {
  return {
    resourceType: 'Observation', id,
    code: { coding: [{ system: 'http://loinc.org', code: '59408-5' }] },
    valueQuantity: { value, unit: '%' },
    effectiveDateTime: when,
  };
}
function vitalResponse(entries: unknown[]): Response {
  return { ok: true, status: 200, json: async () => ({ entries }) } as unknown as Response;
}

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function loadApi(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/bodyHub');
}

describe('bodyHub api', () => {
  it('overlayMeasured：有量測→覆寫值＋demo=false＋trend；無量測→維持示範', () => {
    const latest = new Map<VitalType, { value: number; unit: string; t: number }>([
      ['spo2', { value: 97, unit: '%', t: 2 }],
    ]);
    const trends = new Map<VitalType, { value: number }[]>([
      ['spo2', [{ value: 95 }, { value: 96 }, { value: 97 }]],
    ]);
    const out = overlayMeasured(clone(), latest, trends);
    const resp = out.systems.find((s) => s.id === 'respiratory')!;
    const spo2 = resp.metrics.find((m) => m.key === 'spo2')!;
    expect(spo2.value).toBe(97);
    expect(spo2.demo).toBe(false);
    expect(spo2.trend).toEqual([95, 96, 97]);
    // 未量測維度（骨骼）維持示範
    const bone = out.systems.find((s) => s.id === 'skeletal')!.metrics[0];
    expect(bone.demo).toBe(true);
  });

  it('DEV 後端不可用 → 退示範（lastSource=mock、8 系統、spo2 仍 demo）', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const data = await api.fetchBodyHub('pat-1');
    expect(api.lastSource).toBe('mock');
    expect(data.systems).toHaveLength(8);
    const spo2 = data.systems.find((s) => s.id === 'respiratory')!.metrics.find((m) => m.key === 'spo2')!;
    expect(spo2.demo).toBe(true);
  });

  it('live：有 spo2 量測 → lastSource=live＋覆寫 spo2 值＋demo=false', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(vitalResponse([
      spo2Obs('o1', 95, '2026-11-01T08:00:00Z'),
      spo2Obs('o2', 99, '2026-11-03T08:00:00Z'),
    ])));
    const data = await api.fetchBodyHub('pat-1');
    expect(api.lastSource).toBe('live');
    const spo2 = data.systems.find((s) => s.id === 'respiratory')!.metrics.find((m) => m.key === 'spo2')!;
    expect(spo2.value).toBe(99); // 取最新
    expect(spo2.demo).toBe(false);
  });

  it('PROD + 後端失敗 → 拋錯（fail-closed，不退示範）', async () => {
    const api = await loadApi({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(api.fetchBodyHub('pat-1')).rejects.toThrow();
  });

  it('🔴 去敏：非 opaque id（../x）一律拋錯', async () => {
    const api = await loadApi({ PROD: false });
    await expect(api.fetchBodyHub('../x')).rejects.toThrow();
  });

  it('🔴 示範資料不含送件/申報語彙', () => {
    expect(JSON.stringify(BODY_HUB_MOCK)).not.toMatch(/申報|送件|請款|計價|扣額/);
  });
});

describe('BodyHubPage 渲染', () => {
  function renderPage() {
    return render(
      <MemoryRouter initialEntries={['/cases/pat-1/body-hub']}>
        <Routes><Route path="/cases/:id/body-hub" element={<BodyHubPage />} /></Routes>
      </MemoryRouter>,
    );
  }

  it('後端不可用 → 示範標記＋八系統標題＋示範 tag；無送件/申報/計算動作鈕', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'bodyHub 健康中樞', level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('示範資料（後端未連線）')).toBeTruthy());
    // 八系統標題皆在
    for (const name of ['腦部與精神', '呼吸系統', '心血管系統', '消化系統', '身體組成', '肌肉系統', '骨骼系統', '運動能力']) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    // 示範 tag 至少一處
    expect(screen.getAllByText('示範').length).toBeGreaterThan(0);
    // 🔴 無任何按鈕帶送件/申報/計算/試算/扣額
    for (const btn of screen.queryAllByRole('button')) {
      expect(btn.textContent ?? '').not.toMatch(/申報|送件|計算|試算|扣額/);
    }
  });
});
