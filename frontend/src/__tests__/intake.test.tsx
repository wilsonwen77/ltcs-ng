// 入案測試（F1 嚴格驗證/表單/畫面流即時驗證、F2 去敏草稿白名單/aria/opaque id、F3 submitIntake fail-closed+穩定冪等鍵）。
// 單一檔：auth 模組 mock（供 AppProvider 已登入）；api/intake 不 mock（測真實 submitIntake）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('../auth/auth', () => ({
  probeSession: vi.fn(),
  createSession: vi.fn(),
  devToken: vi.fn(),
  logout: vi.fn(),
}));

import {
  CMS_LEVELS,
  DISABILITY_DEGREES,
  LIVING_STATUS,
  WELFARE_TYPES,
  CONTACT_RELATIONS,
  GENDERS,
  clearDraft,
  isIntakeValid,
  useIntakeForm,
  validateIntake,
} from '../state/useIntakeForm';
import type { IntakeForm } from '../state/useIntakeForm';
import { submitIntake, cmsCode } from '../api/intake';
import { AppProvider } from '../state/AppState';
import { probeSession } from '../auth/auth';
import { SUBSYSTEMS } from '../types';
import IntakePage from '../pages/IntakePage';
import i18n from '../i18n';
import { zhHant } from '../i18n/locales/zh-Hant';

const probeMock = probeSession as unknown as ReturnType<typeof vi.fn>;

const EMPTY: IntakeForm = {
  subsystem: '', name: '', gender: '', birthDate: '', agencyType: '', bed: '',
  cmsLevel: '', barthel: '', disabilityDegree: '', livingStatus: '', language: '',
  welfare: '', primaryContactRelation: '', contactName: '', contactPhone: '',
};
function validForm(over: Partial<IntakeForm> = {}): IntakeForm {
  return { ...EMPTY, subsystem: 'homecare', name: '王大明', gender: 'female', birthDate: '1950-01-01', cmsLevel: '第4級', ...over };
}
function stubFetch(resp: Record<string, unknown>) {
  const fn = vi.fn().mockResolvedValue(resp);
  vi.stubGlobal('fetch', fn);
  return fn;
}
function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname}</div>;
}
function renderPage(withProbe = false) {
  probeMock.mockResolvedValue({
    status: 'authenticated',
    ctx: { authenticated: true, tenant: 'tenant-A', patient: null, scope: 'user/*.rs', expiresAt: Math.floor(Date.now() / 1000) + 3600, displayRole: 'staff' },
  });
  return render(
    <MemoryRouter initialEntries={['/intake']}>
      <AppProvider>
        <IntakePage />
        {withProbe && <LocationProbe />}
      </AppProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  clearDraft();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  try {
    sessionStorage.clear();
    localStorage.clear();
  } catch {
    /* ignore */
  }
});

describe('F1 validateIntake 嚴格（enum 白名單/真實日期/嚴格整數）', () => {
  it('空表 → 必填皆報錯', () => {
    const e = validateIntake(EMPTY);
    expect(e.subsystem && e.name && e.gender && e.birthDate && e.cmsLevel).toBeTruthy();
  });
  it('非法 enum 成員 → 報錯（擋竄改草稿）', () => {
    expect(validateIntake(validForm({ subsystem: 'X' as never })).subsystem).toBeTruthy();
    expect(validateIntake(validForm({ gender: 'Y' as never })).gender).toBeTruthy();
    expect(validateIntake(validForm({ cmsLevel: '第99級' })).cmsLevel).toBeTruthy();
    expect(validateIntake(validForm({ disabilityDegree: '超級' })).disabilityDegree).toBeTruthy();
  });
  it('無效日曆日 2024-02-30 → 報錯；合法 → 無', () => {
    expect(validateIntake(validForm({ birthDate: '2024-02-30' })).birthDate).toBeTruthy();
    expect(validateIntake(validForm({ birthDate: '2024-02-29' })).birthDate).toBeUndefined();
    expect(validateIntake(validForm({ birthDate: '2999-01-01' })).birthDate).toBeTruthy();
  });
  it('巴氏嚴格整數：1e2/科學記號/超範圍 → 報錯；20 → 無', () => {
    expect(validateIntake(validForm({ barthel: '1e2' })).barthel).toBeTruthy();
    expect(validateIntake(validForm({ barthel: '12.5' })).barthel).toBeTruthy();
    expect(validateIntake(validForm({ barthel: '120' })).barthel).toBeTruthy();
    expect(validateIntake(validForm({ barthel: ' 20 ' })).barthel).toBeTruthy(); // 前後空白不接受
    expect(validateIntake(validForm({ barthel: '20' })).barthel).toBeUndefined();
  });
  it('住宿機構 → 床號必填；完整有效 → true', () => {
    expect(validateIntake(validForm({ subsystem: 'livecare' })).bed).toBeTruthy();
    expect(isIntakeValid(validForm({ subsystem: 'livecare', bed: 'A-12' }))).toBe(true);
    expect(isIntakeValid(validForm())).toBe(true);
  });
});

describe('F2 草稿白名單（姓名與自由文字一律不落 storage）', () => {
  it('只存 enum 白名單；姓名/服務型態/語言 不寫入', () => {
    const { result } = renderHook(() => useIntakeForm());
    act(() => {
      result.current.setField('cmsLevel', '第4級');
      result.current.setField('name', '機密姓名');
      result.current.setField('agencyType', '張姓服務');
      result.current.setField('language', '林氏語');
    });
    act(() => {
      result.current.setField('bed', '床位張三');
      result.current.setField('birthDate', '1940-05-06');
      result.current.setField('barthel', '42');
    });
    const raw = sessionStorage.getItem('ltcs-ng.intake.draft') ?? '';
    const draft = JSON.parse(raw) as Record<string, unknown>;
    expect(raw).toContain('第4級');
    // 姓名與所有自由文字/非白名單欄位一律不落盤。
    expect(raw).not.toContain('機密姓名');
    expect(raw).not.toContain('張姓服務');
    expect(raw).not.toContain('林氏語');
    expect(raw).not.toContain('床位張三');
    expect(draft.bed).toBeUndefined();
    expect(draft.birthDate).toBeUndefined();
    expect(draft.barthel).toBeUndefined();
    expect(draft.name).toBeUndefined();
  });
  it('重載草稿：還原 enum、自由文字/姓名為空', () => {
    const h1 = renderHook(() => useIntakeForm());
    act(() => {
      h1.result.current.setField('cmsLevel', '第5級');
      h1.result.current.setField('name', '機密姓名');
      h1.result.current.setField('agencyType', '機密服務');
    });
    const h2 = renderHook(() => useIntakeForm());
    expect(h2.result.current.form.cmsLevel).toBe('第5級');
    expect(h2.result.current.form.name).toBe('');
    expect(h2.result.current.form.agencyType).toBe('');
  });
  it('legacy/非法草稿：載入即清洗（姓名鍵剔除、非法 enum 值丟棄、重寫 storage）（Codex R3 Major）', () => {
    sessionStorage.setItem(
      'ltcs-ng.intake.draft',
      JSON.stringify({ name: '王大明', cmsLevel: '王大明', subsystem: 'homecare' }),
    );
    const { result } = renderHook(() => useIntakeForm());
    expect(result.current.form.subsystem).toBe('homecare'); // 合法成員保留
    expect(result.current.form.cmsLevel).toBe(''); // 姓名塞進 enum → 丟棄
    expect(result.current.form.name).toBe('');
    const raw = sessionStorage.getItem('ltcs-ng.intake.draft') ?? '';
    expect(raw).not.toContain('王大明'); // 🔴 storage 已被清洗（舊敏感/非法值移除）
  });
});

describe('F3 submitIntake fail-closed + opaque id + 穩定冪等鍵', () => {
  it('未通過驗證 → 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({ patientId: 'pat-1' }) });
    await expect(submitIntake(EMPTY, 'k1')).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('後端 500 → 拋錯（不假建案）', async () => {
    stubFetch({ ok: false, status: 500, statusText: 'err', json: async () => ({}) });
    await expect(submitIntake(validForm(), 'k1')).rejects.toThrow();
  });
  it('網路錯誤 → 拋錯（不退 mock）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(submitIntake(validForm(), 'k1')).rejects.toThrow();
  });
  it.each([
    ['缺 patientId', {}],
    ['空白 patientId', { patientId: '   ' }],
    ['含真名(CJK) patientId', { patientId: '王大明' }],
    ['含斜線 patientId', { patientId: 'a/b' }],
    ['單點 .', { patientId: '.' }],
    ['雙點 ..', { patientId: '..' }],
    ['含點 a.b', { patientId: 'a.b' }],
  ])('2xx 但 %s → 拋錯（防真名/路徑正規化進 URL）', async (_l, body) => {
    stubFetch({ ok: true, status: 200, json: async () => body });
    await expect(submitIntake(validForm(), 'k1')).rejects.toThrow();
  });
  it('成功(opaque id) → 契約 body + caseId/created + 遮罩姓名；credentials/POST/冪等鍵', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-1', patientId: 'pat-001', displayName: '王大明' }) });
    const r = await submitIntake(validForm(), 'KEY-123');
    expect(r.patientId).toBe('pat-001');
    expect(r.caseId).toBe('pat-1');
    expect(r.created).toBe(true);
    expect(r.displayName).toBe('王○○');
    expect(r.displayName).not.toBe('王大明');
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toContain('/intake/case');
    expect(opts.method).toBe('POST');
    expect(opts.credentials).toBe('include');
    expect(opts.headers['Idempotency-Key']).toBe('KEY-123');
    // 契約 body 結構：patient.name、episodeOfCare.cmsLevel 代碼化(第4級→CMS-4)、type=子系統。
    const body = JSON.parse(String(opts.body));
    expect(body.patient.name).toBe('王大明');
    expect(body.episodeOfCare.cmsLevel).toBe('CMS-4');
    expect(body.episodeOfCare.type).toBe('homecare');
    expect(body.episodeOfCare.status).toBe('active');
    // 最小表單（無聯絡人/福利/語言）→ 選填欄不送。
    expect(body.relatedPerson).toBeUndefined();
    expect(body.coverage).toBeUndefined();
    expect(body.patient.preferredLanguage).toBeUndefined();
  });

  it('契約擴欄：送居住/語言/服務型態/福利/聯絡人；巴氏/身障不送(Batch3)', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-2', patientId: 'pat-1' }) });
    const full = validForm({
      language: '國語,台語', livingStatus: '獨居', welfare: '中低收入戶', agencyType: '居家服務',
      primaryContactRelation: '女兒', contactName: '王聯絡', contactPhone: '0912345678',
      barthel: '20', disabilityDegree: '重度',
    });
    await submitIntake(full, 'k1');
    const body = JSON.parse(String((fn.mock.calls[0][1] as RequestInit).body));
    expect(body.patient.preferredLanguage).toBe('國語,台語');
    expect(body.patient.livingSituation).toBe('獨居');
    expect(body.episodeOfCare.serviceType).toBe('居家服務');
    expect(body.coverage.welfareStatus).toBe('中低收入戶');
    expect(body.relatedPerson).toEqual({ name: '王聯絡', phone: '0912345678', relationship: '女兒' });
    // 🔴 巴氏/身障不隨入案送出（Batch3 開案後評估）。
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('barthel');
    expect(raw).not.toContain('重度');
  });

  it('200 冪等重放 → created=false', async () => {
    stubFetch({ ok: true, status: 200, json: async () => ({ created: false, caseId: 'pat-1', patientId: 'pat-001' }) });
    const r = await submitIntake(validForm(), 'KEY-123');
    expect(r.created).toBe(false);
    expect(r.caseId).toBe('pat-1');
  });

  it('2xx 但 caseId 非 opaque → 拋錯', async () => {
    stubFetch({ ok: true, status: 201, json: async () => ({ created: true, caseId: '王大明', patientId: 'pat-1' }) });
    await expect(submitIntake(validForm(), 'k1')).rejects.toThrow();
  });
  it('重試沿用同一冪等鍵（呼叫端持有）→ 後端可去重', async () => {
    const fn = stubFetch({ ok: false, status: 503, json: async () => ({}) });
    await expect(submitIntake(validForm(), 'SAME-KEY')).rejects.toThrow();
    await expect(submitIntake(validForm(), 'SAME-KEY')).rejects.toThrow();
    const k0 = (fn.mock.calls[0][1] as { headers: Record<string, string> }).headers['Idempotency-Key'];
    const k1 = (fn.mock.calls[1][1] as { headers: Record<string, string> }).headers['Idempotency-Key'];
    expect(k0).toBe('SAME-KEY');
    expect(k1).toBe('SAME-KEY');
  });
});

describe('F1/F2 IntakePage 渲染/即時驗證/去敏', () => {
  it('渲染分區與送出鈕', () => {
    renderPage();
    expect(screen.getByText('個案入案')).toBeTruthy();
    expect(screen.getByText('基本')).toBeTruthy();
    expect(screen.getByText('失能評估')).toBeTruthy();
    expect(screen.getByRole('button', { name: /送出建立個案/ })).toBeTruthy();
  });
  it('即時驗證：blur 空的必填 → 當下顯示錯誤（不必等送出）', () => {
    renderPage();
    expect(screen.queryByText('請選擇子系統')).toBeNull();
    fireEvent.blur(screen.getByLabelText('子系統'));
    expect(screen.getByText('請選擇子系統')).toBeTruthy();
  });
  it('必填未完成就送出 → 顯示提示、且不發出任何請求（fail-closed）', () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    renderPage();
    fireEvent.submit(screen.getByLabelText('個案入案表單'));
    expect(screen.getByText(/尚有欄位需修正/)).toBeTruthy();
    expect(fn).not.toHaveBeenCalled();
  });
  it('子系統選住宿 → 出現床號欄位', () => {
    renderPage();
    expect(screen.queryByLabelText('床號')).toBeNull();
    fireEvent.change(screen.getByLabelText('子系統'), { target: { value: 'livecare' } });
    expect(screen.getByLabelText('床號')).toBeTruthy();
  });
  it('姓名 aria-label 為欄位名、不含真名；不落草稿', () => {
    renderPage();
    const nameInput = screen.getByLabelText('姓名') as HTMLInputElement;
    act(() => {
      fireEvent.change(nameInput, { target: { value: '林志明' } });
    });
    expect(nameInput.getAttribute('aria-label')).toBe('姓名');
    const draft = sessionStorage.getItem('ltcs-ng.intake.draft') ?? '';
    expect(draft).not.toContain('林志明');
  });

  it('冪等鍵生命週期：失敗沿用、成功後換新（Codex R2 M7，頁面層）', async () => {
    let resp: { ok: boolean; status: number; json: () => Promise<unknown> } = {
      ok: false, status: 503, json: async () => ({}),
    };
    const fetchFn = vi.fn(() => Promise.resolve(resp));
    vi.stubGlobal('fetch', fetchFn);
    renderPage();
    const fill = () => {
      fireEvent.change(screen.getByLabelText('子系統'), { target: { value: 'homecare' } });
      fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '王大明' } });
      fireEvent.change(screen.getByLabelText('性別'), { target: { value: 'female' } });
      fireEvent.change(screen.getByLabelText('出生日期'), { target: { value: '1950-01-01' } });
      fireEvent.change(screen.getByLabelText('CMS 失能等級'), { target: { value: '第4級' } });
    };
    const submit = async () => {
      await act(async () => {
        fireEvent.submit(screen.getByLabelText('個案入案表單'));
      });
    };
    const keyOf = (i: number) =>
      (fetchFn.mock.calls[i][1] as { headers: Record<string, string> }).headers['Idempotency-Key'];

    fill();
    await submit(); // 失敗
    await submit(); // 重試（仍失敗）
    resp = { ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-9', patientId: 'pat-9', displayName: '王大明' }) };
    await submit(); // 成功
    expect(fetchFn.mock.calls.length).toBe(3);
    expect(keyOf(0)).toBe(keyOf(1)); // 失敗沿用同鍵
    expect(keyOf(1)).toBe(keyOf(2)); // 成功該次仍同鍵

    resp = { ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-10', patientId: 'pat-10', displayName: '李四' }) };
    fill(); // 成功後 reset 清表單 → 重填
    await submit();
    expect(fetchFn.mock.calls.length).toBe(4);
    expect(keyOf(3)).not.toBe(keyOf(2)); // 成功後換新鍵（防下一案沿用舊鍵）
  });

  it('成功直接進入評估 URL 只含 opaque patientId、不含姓名（Task 2）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-9', patientId: 'pat-9', displayName: '王大明' }) })),
    );
    renderPage(true);
    fireEvent.change(screen.getByLabelText('子系統'), { target: { value: 'homecare' } });
    fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '王大明' } });
    fireEvent.change(screen.getByLabelText('性別'), { target: { value: 'female' } });
    fireEvent.change(screen.getByLabelText('出生日期'), { target: { value: '1950-01-01' } });
    fireEvent.change(screen.getByLabelText('CMS 失能等級'), { target: { value: '第4級' } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('個案入案表單'));
    });
    const path = screen.getByTestId('loc').textContent ?? '';
    expect(path).toBe('/cases/pat-9/assess');
    expect(path).not.toContain('王'); // 真名不進 URL
  });
});

describe('i18n Wave2-B：IntakePage 切語言 fallback 與 enum wire 值不變（契約安全）', () => {
  // 測試專用語系：讓 enum 顯示 label 明顯 ≠ wire 值，才能真正證明 option value 取自 wire 而非 t()。
  const SUBSYSTEM_KEYS = SUBSYSTEMS.map((s) => s.key);
  const mapDistinct = (arr: readonly string[], p: string) =>
    Object.fromEntries(arr.map((v, i) => [v, `${p}_${i}`]));
  const DISTINCT_EN = {
    intake: { title: 'EN_TITLE', submit: 'EN_SUBMIT' },
    enums: {
      gender: mapDistinct(GENDERS, 'G'),
      cms: mapDistinct(CMS_LEVELS, 'C'),
      disability: mapDistinct(DISABILITY_DEGREES, 'D'),
      living: mapDistinct(LIVING_STATUS, 'L'),
      welfare: mapDistinct(WELFARE_TYPES, 'W'),
      relation: mapDistinct(CONTACT_RELATIONS, 'R'),
    },
    subsystems: Object.fromEntries(SUBSYSTEM_KEYS.map((k, i) => [k, `S_${i}`])),
  };
  function installDistinctEn() {
    i18n.addResourceBundle('en', 'translation', DISTINCT_EN, true, true);
  }
  function resetEn() {
    i18n.removeResourceBundle('en', 'translation');
    i18n.addResourceBundle('en', 'translation', {}, true, true);
  }

  it('切 en（空殼）→ 標題/按鈕仍中文(fallback)、無 raw key 洩漏（含 placeholder/aria 屬性與 common.*）', async () => {
    renderPage();
    await screen.findByRole('button', { name: /送出建立個案/ });
    try {
      await act(async () => {
        await i18n.changeLanguage('en'); // en 空殼 → fallbackLng=zh-Hant
      });
      expect(screen.getByRole('heading', { name: '個案入案' })).toBeTruthy();
      expect(screen.getByRole('button', { name: /送出建立個案/ })).toBeTruthy();
      // 直接斷言 placeholder / form aria / note <strong> 結構（不只看 textContent）
      expect(screen.getByPlaceholderText('個案姓名（顯示將去敏）')).toBeTruthy();
      expect(screen.getByPlaceholderText('如 居家服務')).toBeTruthy();
      expect(screen.getByPlaceholderText('如 國語,台語')).toBeTruthy();
      expect(screen.getByPlaceholderText('主要聯絡人（顯示將去敏）')).toBeTruthy();
      expect(screen.getByLabelText('個案入案表單')).toBeTruthy();
      expect(document.querySelector('.intake-note strong')?.textContent).toBe('開案後評估（Batch3）');
      // innerHTML 含屬性值：確保 placeholder/aria 內也無 raw key
      const html = document.body.innerHTML;
      expect(html).not.toMatch(/intake\.[a-zA-Z]/);
      expect(html).not.toMatch(/enums\.[a-zA-Z]/);
      expect(html).not.toMatch(/common\.[a-zA-Z]/);
      expect(html).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 鐵規A：label≠wire 的測試語系下，7 組 enum option value 恆為 wire（證 value 非由 t() 派生）', async () => {
    renderPage();
    await screen.findByLabelText('CMS 失能等級');
    try {
      installDistinctEn(); // 置於 try 內：setup 拋錯時 finally 仍重置 bundle（Codex 2-B R2 MINOR）
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      const groups: [string, readonly string[]][] = [
        ['性別', GENDERS],
        ['子系統', SUBSYSTEM_KEYS],
        ['CMS 失能等級', CMS_LEVELS],
        ['身障程度｜待開案後評估', DISABILITY_DEGREES],
        ['居住狀況', LIVING_STATUS],
        ['福利身份', WELFARE_TYPES],
        ['主要聯絡人關係', CONTACT_RELATIONS],
      ];
      for (const [label, wire] of groups) {
        const sel = screen.getByLabelText(label) as HTMLSelectElement;
        const values = Array.from(sel.options).map((o) => o.value).filter((v) => v !== '');
        expect(values).toEqual([...wire]); // value 恆為 wire（即使顯示已翻成 distinct en）
        const texts = Array.from(sel.options)
          .map((o) => o.textContent ?? '')
          .filter((tx) => tx !== '請選擇');
        // 顯示 label 已是 distinct en（S_/G_/C_...），與 wire 完全不同 → 若 value 綁 t() 這裡會抓到
        expect(texts.every((tx) => !(wire as readonly string[]).includes(tx))).toBe(true);
      }
    } finally {
      resetEn();
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 鐵規A：label≠wire 語系下由頁面送出 → body 仍帶 wire（第4級→CMS-4、居住/福利/關係原值）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-2', patientId: 'pat-1' }) });
    renderPage();
    await screen.findByLabelText('CMS 失能等級');
    try {
      installDistinctEn(); // 置於 try 內：setup 拋錯時 finally 仍重置 bundle（Codex 2-B R2 MINOR）
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      // 以 wire 值選取（option value 必為 wire，否則上一測已紅）
      fireEvent.change(screen.getByLabelText('子系統'), { target: { value: 'homecare' } });
      fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '王大明' } });
      fireEvent.change(screen.getByLabelText('性別'), { target: { value: 'female' } });
      fireEvent.change(screen.getByLabelText('出生日期'), { target: { value: '1950-01-01' } });
      fireEvent.change(screen.getByLabelText('CMS 失能等級'), { target: { value: '第4級' } });
      fireEvent.change(screen.getByLabelText('居住狀況'), { target: { value: '獨居' } });
      fireEvent.change(screen.getByLabelText('福利身份'), { target: { value: '中低收入戶' } });
      fireEvent.change(screen.getByLabelText('聯絡人姓名'), { target: { value: '王聯絡' } });
      fireEvent.change(screen.getByLabelText('聯絡人電話'), { target: { value: '0912345678' } });
      fireEvent.change(screen.getByLabelText('主要聯絡人關係'), { target: { value: '女兒' } });
      await act(async () => {
        fireEvent.submit(screen.getByLabelText('個案入案表單'));
      });
      const body = JSON.parse(String((fn.mock.calls[0][1] as RequestInit).body));
      expect(body.episodeOfCare.cmsLevel).toBe('CMS-4'); // wire→碼映射不受 i18n 影響
      expect(body.patient.livingSituation).toBe('獨居'); // wire 原值
      expect(body.coverage.welfareStatus).toBe('中低收入戶');
      expect(body.relatedPerson.relationship).toBe('女兒');
    } finally {
      resetEn();
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('enum locale key 與 wire 陣列雙向一致（防型別單向漂移：多/缺 key 皆不符）', () => {
    const pairs: [Record<string, string>, readonly string[]][] = [
      [zhHant.enums.gender, GENDERS],
      [zhHant.enums.cms, CMS_LEVELS],
      [zhHant.enums.disability, DISABILITY_DEGREES],
      [zhHant.enums.living, LIVING_STATUS],
      [zhHant.enums.welfare, WELFARE_TYPES],
      [zhHant.enums.relation, CONTACT_RELATIONS],
    ];
    for (const [locale, wire] of pairs) {
      expect(Object.keys(locale).sort()).toEqual([...wire].sort()); // 不多不少
    }
  });
});

describe('i18n Wave2-F：IntakePage 錯誤訊息 error-key 切語言 fallback', () => {
  it('送出顯錯→切 en 仍顯中文(fallback)、innerHTML 無 raw errors. key', async () => {
    renderPage();
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('個案入案表單'));
    });
    // attempted → 錯誤以 t(error-key) 呈現（zh 鏡像）
    expect(screen.getByText('請選擇子系統')).toBeTruthy();
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      // en 空殼 → 回退中文；錯誤文字仍在、且畫面(含屬性)無 raw errors. key
      expect(screen.getByText('請選擇子系統')).toBeTruthy();
      expect(document.body.innerHTML).not.toMatch(/errors\.[a-zA-Z]/);
      expect(document.body.innerHTML).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });
});

// ───────────────────────── D2：intake CMS 7→10 擴充 ─────────────────────────
describe('D2 CMS 等級 7→10（對齊 backend SSOT、不破既有）', () => {
  it('CMS_LEVELS＝backend assessment-codes.ts 的 10 個顯示（順序一致，backend 變更即紅）', () => {
    const backendSrc = readFileSync(resolve(process.cwd(), '../backend/src/assessment/assessment-codes.ts'), 'utf8');
    const displays: string[] = [];
    const re = /'CMSLevel-[0-9a-f]+',\s*\/\/\s*(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(backendSrc))) displays.push(m[1]);
    expect(displays.length).toBe(10);
    expect([...CMS_LEVELS]).toEqual(displays); // 前端下拉＝backend 10 顯示、同序
  });
  it('🔴 回歸：既有 7 級不破＋新增 1a/1b/1 皆為合法成員', () => {
    for (const lv of ['第2級', '第3級', '第4級', '第5級', '第6級', '第7級', '第8級']) {
      expect((CMS_LEVELS as readonly string[]).includes(lv)).toBe(true);
    }
    for (const lv of ['第1a級', '第1b級', '第1級']) {
      expect((CMS_LEVELS as readonly string[]).includes(lv)).toBe(true);
      expect(validateIntake(validForm({ cmsLevel: lv as never })).cmsLevel).toBeUndefined(); // 可選、驗證通過
    }
  });
  it('cmsCode 映射 10 級（含 1a/1b/1；不靜默丟）', () => {
    expect(cmsCode('第1a級')).toBe('CMS-1a');
    expect(cmsCode('第1b級')).toBe('CMS-1b');
    expect(cmsCode('第1級')).toBe('CMS-1');
    expect(cmsCode('第4級')).toBe('CMS-4'); // 回歸
    expect(cmsCode('第8級')).toBe('CMS-8');
    // cmsCode 為格式轉換（成員性由 validateIntake 的 inSet 把關）；非「第N級」樣式→undefined。
    expect(cmsCode('王大明')).toBeUndefined();
    expect(cmsCode('CMS-4')).toBeUndefined();
  });
  it('🔴 submit：cmsLevel 第1a級 → episodeOfCare.cmsLevel=CMS-1a（不被靜默丟）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, caseId: 'pat-2', patientId: 'pat-1' }) });
    await submitIntake(validForm({ cmsLevel: '第1a級' }), 'k1');
    const body = JSON.parse(String((fn.mock.calls[0][1] as RequestInit).body));
    expect(body.episodeOfCare.cmsLevel).toBe('CMS-1a');
  });
});
