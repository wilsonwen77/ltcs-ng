// 喘息服務：api 解析/建立/服務型態/戶外旗標/mock fail-closed；頁面表單＋清單渲染＋戶外旗標僅居家；不洩給付碼/金額。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createRespite, listRespites } from '../api/respite';
import { RESPITE_MOCK } from '../data/respiteMock';
import CaseRespitePage from '../pages/CaseRespitePage';

const RESPITE_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-respite';
const SERVICE_SETTING_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/RespiteServiceSetting';
const OUTDOOR_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-respite-outdoor-extension';
const PAT = 'c00578b0-5b37-49a1-b82b-03d807f5b3a9'; // opaque（UUID 外形）

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
function obs(opts: { id: string; setting: string; outdoor?: boolean }) {
  return {
    resourceType: 'Observation', id: opts.id, status: 'final',
    code: { coding: [{ system: RESPITE_CODE_SYSTEM, code: 'respite-service-record' }], text: '喘息服務' },
    effectivePeriod: { start: '2026-11-02T09:00:00Z', end: '2026-11-02T13:00:00Z' },
    component: [{ code: { coding: [{ system: SERVICE_SETTING_SYSTEM, code: opts.setting }] }, valueString: opts.setting }],
    ...(opts.outdoor ? { extension: [{ url: OUTDOOR_URL, valueBoolean: true }] } : {}),
  };
}

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function loadApi(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/respite');
}

describe('respite api', () => {
  it('listRespites：解析服務型態＋戶外旗標；非喘息碼略過', async () => {
    const entries = [
      obs({ id: 'r1', setting: 'home', outdoor: true }),
      obs({ id: 'r2', setting: 'day-care' }),
      { resourceType: 'Observation', id: 'other', code: { coding: [{ system: 'x', code: 'y' }] } },
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ patientId: PAT, total: 3, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listRespites(PAT);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/respites\/active\?patientId=/);
    expect(rows.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(rows[0]).toMatchObject({ setting: 'home', outdoorExtension: true });
    expect(rows[1]).toMatchObject({ setting: 'day-care', outdoorExtension: false });
  });

  it('createRespite：POST 帶 Idempotency-Key(resp-)＋服務型態/時段，回傳落地列', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: obs({ id: 'r-new', setting: 'home' }) }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const row = await createRespite({ patientId: PAT, setting: 'home', start: '2026-11-02T09:00:00Z', end: '2026-11-02T13:00:00Z' });
    expect(row.id).toBe('r-new');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/respites$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^resp-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: PAT, setting: 'home' });
  });

  it('createRespite：戶外延伸僅居家可標記（非 home + outdoor → 前端即丟，不打後端）', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createRespite({ patientId: PAT, setting: 'day-care', start: '2026-11-02T09:00:00Z', end: '2026-11-02T13:00:00Z', outdoorExtension: true })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createRespite：結束須晚於開始（不打後端）', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createRespite({ patientId: PAT, setting: 'home', start: '2026-11-02T13:00:00Z', end: '2026-11-02T09:00:00Z' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('非 opaque 個案 id → 丟且不打後端', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(listRespites('王大明')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('PROD + 後端失敗 → 拋錯（fail-closed，不退 mock）', async () => {
    const api = await loadApi({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(api.listRespites(PAT)).rejects.toThrow();
  });

  it('反向對照：DEV 後端不可用 → 退示範資料（lastSource=mock）', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const rows = await api.listRespites(PAT);
    expect(api.lastSource).toBe('mock');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.setting === 'home' && r.outdoorExtension)).toBe(true);
  });

  it('🔴 示範資料不含給付碼/金額字樣', () => {
    const serialized = JSON.stringify(RESPITE_MOCK);
    expect(serialized).not.toMatch(/給付碼|金額|額度|部分負擔|\$|NT\$/);
  });
});

describe('CaseRespitePage 渲染', () => {
  function renderPage() {
    return render(
      <MemoryRouter initialEntries={[`/cases/${PAT}/respite`]}>
        <Routes><Route path="/cases/:id/respite" element={<CaseRespitePage />} /></Routes>
      </MemoryRouter>,
    );
  }

  it('後端不可用 → 顯示示範資料標記與清單，戶外旗標僅居家可勾', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    renderPage();
    expect(await screen.findByRole('heading', { name: '喘息服務紀錄', level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('示範資料（後端未連線）')).toBeTruthy());
    // 預設居家 → 戶外延伸可勾
    const outdoor = screen.getByRole('checkbox') as HTMLInputElement;
    expect(outdoor.disabled).toBe(false);
    // 切到日照 → 戶外延伸停用
    fireEvent.change(screen.getByDisplayValue('居家喘息'), { target: { value: 'day-care' } });
    await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true));
  });
});
