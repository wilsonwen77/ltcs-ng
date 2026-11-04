// 個案清單導航去敏（Codex 揪 Major：真名不得進 URL）。
// 真 router + Routes：opaque id 點擊→掛載詳情路由(證明真導向)；name-like id 卡片停用、不導航。
// 註：復水(probeSession)會觸發 listCases 再跑→按鈕節點更新，故點擊前重查最新節點避免 stale race。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import i18n from '../i18n';
import type { PatientCase } from '../types';

vi.mock('../auth/auth', () => ({
  probeSession: vi.fn(),
  createSession: vi.fn(),
  devToken: vi.fn(),
  logout: vi.fn(),
}));
vi.mock('../api/cases', () => ({ listCases: vi.fn(), getCase: vi.fn(), lastSource: 'live' }));

import { AppProvider } from '../state/AppState';
import { probeSession } from '../auth/auth';
import { listCases, getCase } from '../api/cases';
import PatientListPage from '../pages/PatientListPage';
import PatientDetailPage from '../pages/PatientDetailPage';

const getCaseMock = getCase as unknown as ReturnType<typeof vi.fn>;

const probeMock = probeSession as unknown as ReturnType<typeof vi.fn>;
const listMock = listCases as unknown as ReturnType<typeof vi.fn>;

function mkCase(id: string, displayName: string): PatientCase {
  return {
    id, subsystem: 'homecare', displayName, gender: 'female', age: 80, bed: null,
    cmsLevel: '第4級', status: 'active', statusLabel: '服務中', agencyType: '居家',
    conditions: [], disabilityDegree: null, livingStatus: null, language: null,
    welfare: null, primaryContactRelation: null, lastAssessmentDate: null, observations: [],
  };
}

function DetailStub() {
  const { id } = useParams<{ id: string }>();
  return <div data-testid="detail">detail:{id}</div>;
}

function renderList() {
  // 本測試直接渲染 PatientListPage（無 RequireAuth、不需登入態）；回 unauthenticated 讓 session
  // 維持 null、避免復水造成 loading flicker 使按鈕瞬時消失。清單守衛不依賴 session。
  probeMock.mockResolvedValue({ status: 'unauthenticated' });
  return render(
    <MemoryRouter initialEntries={['/cases']}>
      <AppProvider>
        <Routes>
          <Route path="/cases" element={<PatientListPage />} />
          <Route path="/cases/:id" element={<DetailStub />} />
        </Routes>
      </AppProvider>
    </MemoryRouter>,
  );
}

const freshBtn = (name: RegExp) => screen.getByRole('button', { name });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('個案清單導航去敏（真名不進 URL）', () => {
  it('opaque id → 卡片可點、真導向 /cases/<id>（掛載詳情為證）', async () => {
    listMock.mockResolvedValue([mkCase('pat-1', '陳○○')]);
    renderList();
    await screen.findByRole('button', { name: /陳○○/ });
    expect((freshBtn(/陳○○/) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(freshBtn(/陳○○/));
    const detail = await screen.findByTestId('detail');
    expect(detail.textContent).toBe('detail:pat-1');
  });

  it('name-like id（真名）→ 卡片停用、點擊不導向（真名不進 URL）', async () => {
    listMock.mockResolvedValue([mkCase('王大明', '林○○')]);
    renderList();
    await screen.findByRole('button', { name: /林○○/ });
    expect((freshBtn(/林○○/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(freshBtn(/林○○/));
    expect(screen.queryByTestId('detail')).toBeNull(); // 未導向
    expect(screen.getByLabelText('個案清單')).toBeTruthy(); // 停留清單
  });

  it('混合清單：安全可點、不安全停用', async () => {
    listMock.mockResolvedValue([mkCase('pat-2', '王○○'), mkCase('a/b', '李○○')]);
    renderList();
    await screen.findByRole('button', { name: /王○○/ });
    expect((freshBtn(/王○○/) as HTMLButtonElement).disabled).toBe(false);
    expect((freshBtn(/李○○/) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('性別標色（女粉男藍）：個案卡帶 data-sex 供 CSS 左緣條（Wilson 2026-11-04 套主題 A）', () => {
  it('female/male/unknown → case-card data-sex 對應；僅 female/male 由 CSS 上粉/藍', async () => {
    listMock.mockResolvedValue([
      { ...mkCase('pat-f', '陳○○'), gender: 'female' as const },
      { ...mkCase('pat-m', '張○○'), gender: 'male' as const },
      { ...mkCase('pat-u', '吳○○'), gender: 'unknown' as const },
    ]);
    renderList();
    await screen.findByRole('button', { name: /陳○○/ });
    expect(freshBtn(/陳○○/).getAttribute('data-sex')).toBe('female'); // → var(--female) 粉
    expect(freshBtn(/張○○/).getAttribute('data-sex')).toBe('male');   // → var(--male) 藍
    expect(freshBtn(/吳○○/).getAttribute('data-sex')).toBe('unknown'); // CSS 無對應選擇器 → 不上色
  });
});

describe('i18n Wave2-A：遷移頁切語言 fallback（缺 en key 回退 zh-Hant、不漏字/不洩 key）', () => {
  it('切 en → PatientListPage chrome 仍顯中文、無 raw cases.* key 洩漏', async () => {
    listMock.mockResolvedValue([mkCase('pat-1', '陳○○')]);
    renderList();
    await screen.findByRole('button', { name: /陳○○/ });
    try {
      await act(async () => {
        await i18n.changeLanguage('en'); // en 空殼 → fallbackLng=zh-Hant
      });
      // 靜態文案仍為中文（回退、不漏字）
      expect(screen.getByPlaceholderText('搜尋姓名 / 床號 / CMS 等級')).toBeTruthy();
      expect(screen.getByRole('heading', { name: /個案清單/ })).toBeTruthy();
      // 插值 key 正確展開（無殘留 {{ }}）、且畫面無 raw i18n key 洩漏
      expect(document.body.textContent).not.toMatch(/\{\{/);
      expect(document.body.textContent).not.toMatch(/cases\.[a-zA-Z]/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant'); // 還原，避免污染其他測試
      });
    }
  });
});

describe('個案詳情 route 去敏（真名 id → 導回清單、不查詢）', () => {
  it('PatientDetailPage 非 opaque id（真名）→ replace 導回清單、不呼叫 getCase', async () => {
    probeMock.mockResolvedValue({ status: 'unauthenticated' });
    render(
      <MemoryRouter initialEntries={['/cases/王大明']}>
        <AppProvider>
          <Routes>
            <Route path="/cases/:id" element={<PatientDetailPage />} />
            <Route path="/cases" element={<div data-testid="list">list</div>} />
          </Routes>
        </AppProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('list')).toBeTruthy(); // 已導回清單
    expect(getCaseMock).not.toHaveBeenCalled(); // 不以真名 id 查詢
    expect(screen.queryByText('王大明')).toBeNull();
  });
});

describe('F3 讀路徑錯誤態（Stage4：PROD 失敗不永久 loading、顯錯、fail-closed 不退 mock）', () => {
  it('listCases reject → 停 loading＋顯 errLoad、無清單、無 mock 來源標籤', async () => {
    probeMock.mockResolvedValue({ status: 'unauthenticated' });
    listMock.mockRejectedValue(new Error('PROD 503')); // 模擬 PROD fail-closed 拋錯
    renderList();
    const alert = await screen.findByRole('alert'); // cases.errLoad（role=alert）
    expect(alert.textContent ?? '').toContain('載入失敗');
    expect(screen.queryByText('載入中…')).toBeNull(); // 停 loading
    expect(screen.queryByRole('list')).toBeNull(); // 無個案清單
    expect(screen.queryByText(/示範資料/)).toBeNull(); // 錯誤態不顯 mock 來源標籤
  });

  it('getCase reject → 停 loading＋顯 errLoad，不渲染個案', async () => {
    probeMock.mockResolvedValue({ status: 'unauthenticated' });
    getCaseMock.mockRejectedValue(new Error('PROD 401'));
    render(
      <MemoryRouter initialEntries={['/cases/pat-1']}>
        <AppProvider>
          <Routes>
            <Route path="/cases/:id" element={<PatientDetailPage />} />
            <Route path="/cases" element={<div data-testid="list">list</div>} />
          </Routes>
        </AppProvider>
      </MemoryRouter>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent ?? '').toContain('載入失敗');
    expect(screen.queryByText('載入中…')).toBeNull(); // 停 loading
    expect(getCaseMock).toHaveBeenCalledWith('pat-1'); // 有以 opaque id 查詢（但失敗）
  });
});
