import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { NHI_SYSTEM, searchDrugs, toBinding, type DrugCandidate } from '../api/medication';
import QuickSelect, { reorderByPriority } from '../components/medication/QuickSelect';
import MedicationDetail from '../components/medication/MedicationDetail';
import MedicationPage from '../pages/MedicationPage';
import { isFavorite, pushRecent, readFavorites, readRecent, toggleFavorite } from '../lib/recentDrugs';

vi.mock('../state/AppState', () => ({
  useApp: () => ({
    session: { tenant: 'tenant-A', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    loading: false,
    role: 'supervisor',
    subsystem: 'homecare',
    setSubsystem: vi.fn(),
    logout: vi.fn(),
  }),
}));

const candidate: DrugCandidate = {
  source: 'live',
  nhiCode: 'A100000001', nameZh: '有效測試藥', nameEn: 'Active test medicine',
  form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: 'manufacturer',
  atcCode: 'A01AA01', atcLabel: '', highAlert: null, controlled: false,
};

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  try { localStorage.clear(); } catch { /* jsdom 一律有，保險 */ }
});

describe('medication live API contract', () => {
  it('empty query does not call the backend', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(searchDrugs('   ')).resolves.toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps only a valid backend candidate and marks it live', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{ ...candidate, source: undefined }])));
    await expect(searchDrugs('有效')).resolves.toEqual([candidate]);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/medication/search?'), expect.objectContaining({ credentials: 'include' }));
  });

  it('accepts unknown high-alert status but rejects an invalid value', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ ...candidate, source: undefined, highAlert: null }])));
    await expect(searchDrugs('有效')).resolves.toEqual([candidate]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ ...candidate, source: undefined, highAlert: 'unknown' }])));
    await expect(searchDrugs('有效')).rejects.toThrow(/回應格式/);
  });

  it('fails closed on HTTP or malformed response and never returns mock', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({}, false, 503)));
    await expect(searchDrugs('有效')).rejects.toThrow(/503/);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ nhiCode: 'fake' }])));
    await expect(searchDrugs('有效')).rejects.toThrow(/回應格式/);
  });

  it('builds FHIR coding only from a live candidate and the frozen canonical', () => {
    expect(toBinding(candidate).coding[0]).toEqual({ system: NHI_SYSTEM, code: candidate.nhiCode, display: candidate.nameZh });
    expect(() => toBinding({ ...candidate, source: 'mock' })).toThrow(/mock|正式資料來源/);
  });
});

describe('QuickSelect live states', () => {
  it('shows loading then live results and allows keyboard selection', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const onSelect = vi.fn();
    render(<QuickSelect onSelect={onSelect} debounceMs={0} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '有效' } });
    expect(await screen.findByText('搜尋中…')).toBeTruthy();
    resolveFetch(response([{ ...candidate, source: undefined }]));
    await screen.findByRole('listbox');
    expect(screen.getByText('高警訊未評估')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ coding: expect.any(Array) }), candidate);
  });

  it('shows an honest error and no candidate when the backend fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    render(<QuickSelect onSelect={vi.fn()} debounceMs={0} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    expect((await screen.findByRole('alert')).textContent).toContain('藥品主檔查詢失敗');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('cannot select a stale result while the next query is still debouncing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{ ...candidate, source: undefined }])));
    const onSelect = vi.fn();
    render(<QuickSelect onSelect={onSelect} debounceMs={50} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '有效' } });
    await screen.findByRole('listbox');
    fireEvent.change(input, { target: { value: '另一種藥' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('QuickSelect 常用/在用優先排序（SPEC §五）', () => {
  const other: DrugCandidate = { ...candidate, nhiCode: 'B200000002', nameZh: '另一種藥', nameEn: 'Another' };

  it('reorderByPriority：命中碼置前、維持其餘相關度次序；空優先或無命中則不動', () => {
    expect(reorderByPriority([candidate, other], ['B200000002']).map((c) => c.nhiCode))
      .toEqual(['B200000002', 'A100000001']);
    expect(reorderByPriority([candidate, other], []).map((c) => c.nhiCode))
      .toEqual(['A100000001', 'B200000002']);
    expect(reorderByPriority([candidate, other], ['ZZZ']).map((c) => c.nhiCode))
      .toEqual(['A100000001', 'B200000002']);
  });

  it('候選把常用碼置頂並標「常用」tag（後端相關度之上再重排）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      { ...candidate, source: undefined }, { ...other, source: undefined },
    ])));
    render(<QuickSelect onSelect={vi.fn()} debounceMs={0} priorityCodes={['B200000002']} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '藥' } });
    await screen.findByRole('listbox');
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('另一種藥'); // 常用者置頂
    expect(options[0].textContent).toContain('常用');
    expect(options[1].textContent).toContain('有效測試藥');
  });
});

describe('registered medication route', () => {
  it('is reachable through the authenticated App router', async () => {
    render(<MemoryRouter initialEntries={['/medication']}><App /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: '藥品主檔' })).toBeTruthy();
    // T2：新增底部 Tab 後，「藥品」導覽連結同時存在於頂欄與底部 Tab（響應式雙導覽，
    // 由 CSS 依視窗擇一顯示）。可達性原意＝至少有一條導覽連結可達，改用 getAllByRole。
    expect(screen.getAllByRole('link', { name: '藥品' }).length).toBeGreaterThanOrEqual(1);
  });
});

// 藥品三層詳細頁（SPEC §一之一）：層1 藥名 → 層2 外觀圖＋欄位 → 層3 on-demand 內嵌仿單。
const fullDrug = {
  ...candidate, source: undefined,
  ingredient: '成分X', licenseNo: '衛部藥製字第000000號', indication: '測試適應症', dosage: '每日一次',
  monographPdfUrl: 'https://mcp.fda.gov.tw/im/0001.pdf',
  cartonPdfUrl: null,
  appearanceImageUrl: 'https://mcp.fda.gov.tw/ap/0001.png',
};

describe('MedicationDetail 三層詳細頁', () => {
  it('層2：載入後顯示官方外觀圖＋結構欄位，只顯示有值欄位（不捏資料）、走正式 API', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(fullDrug)));
    render(<MedicationDetail candidate={candidate} />);
    const img = (await screen.findByAltText(/有效測試藥.*藥品外觀/)) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://mcp.fda.gov.tw/ap/0001.png');
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(screen.getByText('測試適應症')).toBeTruthy();
    expect(screen.getByText('成分X')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/medication/A100000001'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('層3：點「看完整仿單」才內嵌官方 PDF（on-demand），再點收合', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(fullDrug)));
    render(<MedicationDetail candidate={candidate} />);
    const btn = await screen.findByRole('button', { name: '看完整仿單' });
    expect(screen.queryByTitle(/完整仿單/)).toBeNull(); // 尚未點＝不自動載入怪檔
    fireEvent.click(btn);
    const frame = screen.getByTitle(/有效測試藥.*完整仿單/) as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('https://mcp.fda.gov.tw/im/0001.pdf');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    const link = screen.getByRole('link', { name: '在新分頁開啟' }) as HTMLAnchorElement;
    expect(link.getAttribute('rel')).toContain('noreferrer');
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));
    expect(screen.queryByTitle(/完整仿單/)).toBeNull();
  });

  it('外盒次要層：有 cartonPdfUrl 才給「看外盒」，點了才內嵌官方 PDF（no-referrer）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      response({ ...fullDrug, cartonPdfUrl: 'https://mcp.fda.gov.tw/carton/0001.pdf' }),
    ));
    render(<MedicationDetail candidate={candidate} />);
    const btn = await screen.findByRole('button', { name: '看外盒' });
    expect(screen.queryByTitle(/看外盒/)).toBeNull();
    fireEvent.click(btn);
    const frame = screen.getByTitle(/有效測試藥.*看外盒/) as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('https://mcp.fda.gov.tw/carton/0001.pdf');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('無外盒檔：顯示 fallback、不給外盒按鈕（不假裝有檔）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(fullDrug))); // fullDrug.cartonPdfUrl = null
    render(<MedicationDetail candidate={candidate} />);
    expect(await screen.findByText('無外盒圖')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '看外盒' })).toBeNull();
  });

  it('無外觀圖／無仿單：顯示 fallback、不給仿單按鈕（不假裝有檔）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      response({ ...fullDrug, appearanceImageUrl: null, monographPdfUrl: null }),
    ));
    render(<MedicationDetail candidate={candidate} />);
    expect(await screen.findByText('（無外觀圖）')).toBeTruthy();
    expect(screen.getByText('無仿單檔')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '看完整仿單' })).toBeNull();
  });

  it('空欄位不渲染（不捏資料）：indication/dosage 為空時不出現其標籤', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ ...fullDrug, indication: '', dosage: '' })));
    render(<MedicationDetail candidate={candidate} />);
    await screen.findByText('成分X');
    expect(screen.queryByText('適應症')).toBeNull();
    expect(screen.queryByText('用法用量')).toBeNull();
  });

  it('404：誠實顯示查無，不回退假資料', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 404)));
    render(<MedicationDetail candidate={candidate} />);
    expect(await screen.findByText('查無此藥品詳細資料')).toBeTruthy();
  });

  it('後端錯誤：fail-closed 顯示錯誤、無外觀圖', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    render(<MedicationDetail candidate={candidate} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('藥品資料載入失敗');
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
  });
});

describe('recentDrugs 本機捷徑（近期/最愛）', () => {
  const other: DrugCandidate = { ...candidate, nhiCode: 'B200000002', nameZh: '另一種藥' };

  it('pushRecent：最新置頂、依健保碼去重、上限 8', () => {
    pushRecent(candidate);
    pushRecent(other);
    pushRecent(candidate); // 重複 → 置頂且不重複
    const recent = readRecent();
    expect(recent.map((c) => c.nhiCode)).toEqual(['A100000001', 'B200000002']);
    for (let i = 0; i < 12; i += 1) pushRecent({ ...candidate, nhiCode: `C${i}`, source: 'live' });
    expect(readRecent().length).toBe(8);
  });

  it('只存 live 公開候選，mock/非法不入（不回寫假資料）', () => {
    pushRecent({ ...candidate, source: 'mock' } as DrugCandidate);
    expect(readRecent()).toEqual([]);
    toggleFavorite({ ...candidate, source: 'mock' } as DrugCandidate);
    expect(readFavorites()).toEqual([]);
  });

  it('toggleFavorite：加入再移除、isFavorite 一致', () => {
    toggleFavorite(candidate);
    expect(isFavorite('A100000001')).toBe(true);
    toggleFavorite(candidate);
    expect(isFavorite('A100000001')).toBe(false);
  });

  it('壞資料 fail-safe：localStorage 內非陣列 → 回空、不丟例外', () => {
    localStorage.setItem('ltcs.med.recent.v1', '{not json');
    expect(readRecent()).toEqual([]);
    localStorage.setItem('ltcs.med.favorites.v1', '{"a":1}');
    expect(readFavorites()).toEqual([]);
  });
});

describe('MedicationPage 捷徑面板', () => {
  it('顯示近期/最愛 chip，點選帶入已選，點星切換最愛並持久化', async () => {
    // 先播種一筆 live 近期（公開主檔、無 PII）
    localStorage.setItem('ltcs.med.recent.v1', JSON.stringify([candidate]));
    render(<MedicationPage />);
    // 近期 chip 出現
    const pickBtn = await screen.findByRole('button', { name: '有效測試藥' });
    fireEvent.click(pickBtn);
    // 點選後出現已選卡
    expect(await screen.findByRole('heading', { name: '已選：有效測試藥' })).toBeTruthy();
    // 點星→加入最愛並寫入 localStorage
    fireEvent.click(screen.getByRole('button', { name: '加入我的最愛' }));
    expect(isFavorite('A100000001')).toBe(true);
  });

  it('沒有近期/最愛時不渲染捷徑面板', () => {
    render(<MedicationPage />);
    expect(screen.queryByRole('button', { name: '有效測試藥' })).toBeNull();
  });
});
