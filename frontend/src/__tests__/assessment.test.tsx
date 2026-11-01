// Batch3 開案後評估測試（FB3-1 驗證/總分、FB3-2 去敏 opaque 守衛、FB3-3 fail-closed、AssessmentPage 畫面/即時驗證）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import {
  validateAssessment,
  isAssessmentValid,
  barthelTotal,
  BARTHEL_ITEMS,
  CMS_LEVELS,
  DISABILITY_DEGREES,
  type AssessmentForm,
} from '../state/useAssessmentForm';
import { submitAssessment } from '../api/assessment';
import AssessmentPage from '../pages/AssessmentPage';
import i18n from '../i18n';
import { zhHant } from '../i18n/locales/zh-Hant';
// (B) 評估結果呈現模組（同域、合併於本檔避免 sibling 測試檔）
import {
  CMS_LEVEL_MAP, cmsLevelCode, cmsLevelDisplay,
  ASSESSMENT_SYSTEM, BARTHEL_CODE, CMS_CODE, CMS_LEVEL_SYSTEM,
} from '../data/assessmentCodes';
import { toResults, fetchAssessmentResults } from '../api/assessmentResults';
import { ASSESSMENT_RESULTS_MOCK } from '../data/assessmentResultsMock';
import AssessmentResultsPage from '../pages/AssessmentResultsPage';

function emptyForm(): AssessmentForm {
  return { barthel: Object.fromEntries(BARTHEL_ITEMS.map((it) => [it.key, ''])), cmsLevel: '', disabilityDegree: '' };
}
function fullForm(over: Partial<AssessmentForm> = {}): AssessmentForm {
  const barthel = Object.fromEntries(BARTHEL_ITEMS.map((it) => [it.key, it.options[it.options.length - 1].value]));
  return { barthel, cmsLevel: '第4級', disabilityDegree: '重度', ...over };
}
function stubFetch(resp: Record<string, unknown>) {
  const fn = vi.fn().mockResolvedValue(resp);
  vi.stubGlobal('fetch', fn);
  return fn;
}
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cases/:id/assess" element={<AssessmentPage />} />
        <Route path="/cases/:id/careplan" element={<div data-testid="careplan">careplan</div>} />
        <Route path="/cases/:id" element={<div data-testid="detail">detail</div>} />
        <Route path="/cases" element={<div data-testid="list">list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('FB3-1 validateAssessment / 總分', () => {
  it('空表 → 每項巴氏 + CMS + 身障 皆報錯', () => {
    const e = validateAssessment(emptyForm());
    expect(e.barthel && Object.keys(e.barthel).length).toBe(BARTHEL_ITEMS.length);
    expect(e.cmsLevel).toBeTruthy();
    expect(e.disabilityDegree).toBeTruthy();
  });
  it('非法分數（不在該項允許集）→ 報錯', () => {
    const f = fullForm();
    f.barthel.feeding = '7'; // feeding 僅 0/5/10
    expect(validateAssessment(f).barthel?.feeding).toBeTruthy();
  });
  it('🔴 原型注入：own __proto__ key 被記錄為未知評估項目（錯誤容器 Object.create(null)）', () => {
    // 以 JSON.parse 製造 own `__proto__` key（物件字面無法）；容器須為 Object.create(null) 才能記錄此錯誤。
    const barthel = JSON.parse('{"__proto__":"9","feeding":"10"}') as Record<string, string>;
    const e = validateAssessment({ ...fullForm(), barthel });
    expect(e.barthel).toBeTruthy();
    expect(Object.prototype.hasOwnProperty.call(e.barthel, '__proto__')).toBe(true); // own key 真被記錄
    expect((e.barthel as Record<string, string>)['__proto__']).toBe('errors.assessment.barthelUnknown');
  });
  it('完整有效 → true；總分為各項和', () => {
    expect(isAssessmentValid(fullForm())).toBe(true);
    // 全選各項最高分 → 100
    expect(barthelTotal(fullForm())).toBe(100);
    const partial = fullForm({ barthel: { ...fullForm().barthel, stairs: '0' } });
    expect(barthelTotal(partial)).toBe(90);
  });
});

describe('FB3-2/FB3-3 submitAssessment 去敏 + fail-closed', () => {
  it('綁定 caseId 非 opaque（真名）→ 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    await expect(submitAssessment('王大明', fullForm(), 'k1')).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('表單未通過驗證 → 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    await expect(submitAssessment('pat-1', emptyForm(), 'k1')).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('後端 503 → 拋錯（不假成功）', async () => {
    stubFetch({ ok: false, status: 503, json: async () => ({}) });
    await expect(submitAssessment('pat-1', fullForm(), 'k1')).rejects.toThrow();
  });
  it('2xx 但回應 Observation id 非 opaque → 拋錯', async () => {
    stubFetch({ ok: true, status: 201, json: async () => ({ id: '王大明' }) });
    await expect(submitAssessment('pat-1', fullForm(), 'k1')).rejects.toThrow();
  });
  it('🔴 對齊 /fhir/Observation：barthel=valueQuantity、cms=valueCodeableConcept(CMSLevel 碼)、不送 disability', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ id: 'asm-1' }) });
    const r = await submitAssessment('pat-1', fullForm(), 'KEY-9'); // fullForm cmsLevel 第4級、身障 重度
    expect(r.created).toBe(true);
    expect(r.observationIds).toEqual(['asm-1', 'asm-1']); // barthel + cms 兩筆
    expect(fn).toHaveBeenCalledTimes(2);
    const [u0, o0] = fn.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    const [u1, o1] = fn.mock.calls[1] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(u0)).toContain('/fhir/Observation');
    expect(String(u1)).toContain('/fhir/Observation');
    expect(o0.credentials).toBe('include');
    expect(o0.headers['Idempotency-Key']).toBe('KEY-9:barthel');
    expect(o1.headers['Idempotency-Key']).toBe('KEY-9:cms');
    const b0 = JSON.parse(String(o0.body));
    const b1 = JSON.parse(String(o1.body));
    // Barthel：valueQuantity 總分 100、subject 綁個案、評估型別碼
    expect(b0.resourceType).toBe('Observation');
    expect(b0.subject.reference).toBe('Patient/pat-1');
    expect(JSON.stringify(b0.code)).toContain('barthel');
    expect(b0.valueQuantity.value).toBe(100);
    expect(b0.valueQuantity.unit).toBe('score');
    // CMS：valueCodeableConcept 帶 SSOT CMSLevel 碼（第4級→CMSLevel-4b229d07），非 'CMS-4'
    expect(JSON.stringify(b1.code)).toContain('cms');
    expect(b1.valueCodeableConcept.coding[0].code).toBe('CMSLevel-4b229d07');
    expect(JSON.stringify(b1)).not.toContain('CMS-4');
    // 🔴 D3：disability 一律不送（後端無碼）
    expect(JSON.stringify(b0)).not.toContain('重度');
    expect(JSON.stringify(b1)).not.toContain('重度');
    expect(JSON.stringify(b0)).not.toContain('disabilit');
    expect(JSON.stringify(b1)).not.toContain('disabilit');
  });
  it('🔴 effectiveDateTime 用臺北臨床日期（非 UTC）：凌晨不跨日', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-25T20:00:00Z')); // = 2026-10-26 04:00 Asia/Taipei
    try {
      const fn = stubFetch({ ok: true, status: 201, json: async () => ({ id: 'asm-1' }) });
      await submitAssessment('pat-1', fullForm(), 'k1');
      const b = JSON.parse(String((fn.mock.calls[0][1] as RequestInit).body));
      expect(b.effectiveDateTime).toBe('2026-10-26'); // 臺北日期；UTC toISOString 會錯成 2026-10-25
    } finally {
      vi.useRealTimers();
    }
  });
  it('🔴 CMS 顯示未對齊 SSOT 碼（捏造防線）→ 拋錯、不送', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ id: 'asm-1' }) });
    // 竄改 cmsLevel 為不在 SSOT 的顯示 → cmsLevelCode 回 null → 拋錯（barthel 已送、cms 拒建；fail-closed 由頁面層處理）
    await expect(submitAssessment('pat-1', fullForm({ cmsLevel: '第99級' as never }), 'k1')).rejects.toThrow();
    // barthel 可能已送一筆，但 cms 不得以捏造碼送出
    for (const call of fn.mock.calls) {
      const b = JSON.parse(String((call[1] as RequestInit).body));
      if (JSON.stringify(b.code).includes('cms')) throw new Error('不應送出 cms 筆');
    }
  });
});

describe('Task 2 開案→評估跨頁帶入', () => {
  it('只帶入開案表已有的評估欄位，避免使用者重新輸入', () => {
    render(
      <MemoryRouter initialEntries={[{
        pathname: '/cases/pat-1/assess',
        state: { intakeAssessment: { cmsLevel: '第4級', disabilityDegree: '重度' } },
      }]}>
        <Routes><Route path="/cases/:id/assess" element={<AssessmentPage />} /></Routes>
      </MemoryRouter>,
    );
    expect((screen.getByLabelText('進食') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('CMS 失能等級') as HTMLSelectElement).value).toBe('第4級');
    expect((screen.getByLabelText('身障程度') as HTMLSelectElement).value).toBe('重度');
  });
});

describe('AssessmentPage 畫面/即時驗證/去敏守衛', () => {
  it('渲染巴氏 10 項與失能、送出鈕', () => {
    renderAt('/cases/pat-1/assess');
    expect(screen.getByText('開案後評估')).toBeTruthy();
    expect(screen.getByLabelText('進食')).toBeTruthy();
    expect(screen.getByLabelText('上下樓梯')).toBeTruthy();
    expect(screen.getByLabelText('CMS 失能等級')).toBeTruthy();
    expect(screen.getByRole('button', { name: /送出評估/ })).toBeTruthy();
  });
  it('即時驗證：blur 空的 CMS → 當下顯示錯誤', () => {
    renderAt('/cases/pat-1/assess');
    expect(screen.queryByText('請選擇 CMS 失能等級')).toBeNull();
    fireEvent.blur(screen.getByLabelText('CMS 失能等級'));
    expect(screen.getByText('請選擇 CMS 失能等級')).toBeTruthy();
  });
  it('未完成就送出 → 提示、不發請求（fail-closed）', () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    renderAt('/cases/pat-1/assess');
    fireEvent.submit(screen.getByLabelText('開案後評估表單'));
    expect(screen.getByText(/尚有評估項目需完成/)).toBeTruthy();
    expect(fn).not.toHaveBeenCalled();
  });
  it('去敏守衛：route id 為真名(非 opaque) → replace 導回清單、不回顯、真名離開 URL', () => {
    renderAt('/cases/王大明/assess');
    expect(screen.getByTestId('list')).toBeTruthy(); // 已 replace 到 /cases
    expect(screen.queryByLabelText('開案後評估表單')).toBeNull(); // 不回顯評估表單
    expect(screen.queryByText('王大明')).toBeNull();
  });
});

describe('FB3-1/FB3-3 竄改防護與頁面層冪等', () => {
  it.each(BARTHEL_ITEMS.map((it) => [it.label, it.key] as const))(
    '巴氏「%s」非法分數 → 報錯（逐項鎖分數集）',
    (_label, key) => {
      const f = fullForm();
      f.barthel[key] = '999'; // 不在任何項允許集
      expect(validateAssessment(f).barthel?.[key]).toBeTruthy();
    },
  );

  it.each(['__evil', 'constructor', 'toString', 'hasOwnProperty'])(
    '未知 Barthel 欄位 %s（含原型屬性，竄改注入）→ 驗證報錯、submit 不送',
    async (badKey) => {
      const tampered = fullForm();
      (tampered.barthel as Record<string, string>)[badKey] = '10';
      expect(validateAssessment(tampered).barthel?.[badKey]).toBeTruthy(); // 原型屬性不得被當合法
      const fn = stubFetch({ ok: true, status: 201, json: async () => ({ id: 'asm-1' }) });
      await expect(submitAssessment('pat-1', tampered, 'k1')).rejects.toThrow();
      expect(fn).not.toHaveBeenCalled();
    },
  );

  it('cross-set 分數誤用（他項合法、本項非法）→ 報錯', () => {
    // bathing 僅 {0,5}；給 10（進食的合法分）應報錯。
    expect(validateAssessment(fullForm({ barthel: { ...fullForm().barthel, bathing: '10' } })).barthel?.bathing).toBeTruthy();
    // stairs 僅 {0,5,10}；給 15（移位/行走的合法分）應報錯。
    expect(validateAssessment(fullForm({ barthel: { ...fullForm().barthel, stairs: '15' } })).barthel?.stairs).toBeTruthy();
  });

  it('頁面層：填妥送出失敗(503) 沿用冪等鍵、不導頁；成功後進入照護計畫', async () => {
    let resp: { ok: boolean; status: number; json: () => Promise<unknown> } = { ok: false, status: 503, json: async () => ({}) };
    const fetchFn = vi.fn(() => Promise.resolve(resp));
    vi.stubGlobal('fetch', fetchFn);
    renderAt('/cases/pat-1/assess');
    const fill = () => {
      for (const it of BARTHEL_ITEMS) {
        fireEvent.change(screen.getByLabelText(it.label), { target: { value: it.options[it.options.length - 1].value } });
      }
      fireEvent.change(screen.getByLabelText('CMS 失能等級'), { target: { value: '第4級' } });
      fireEvent.change(screen.getByLabelText('身障程度'), { target: { value: '重度' } });
    };
    const submit = async () => {
      await act(async () => {
        fireEvent.submit(screen.getByLabelText('開案後評估表單'));
      });
    };
    const keyOf = (i: number) => (fetchFn.mock.calls[i][1] as { headers: Record<string, string> }).headers['Idempotency-Key'];
    fill();
    await submit(); // 503 失敗
    await submit(); // 重試（仍失敗）
    expect(screen.queryByTestId('detail')).toBeNull(); // 失敗不導頁
    expect(keyOf(0)).toBe(keyOf(1)); // 失敗沿用同鍵（兩次都卡在 barthel POST）
    resp = { ok: true, status: 201, json: async () => ({ id: 'asm-9' }) };
    await submit(); // 成功（barthel + cms 兩 POST）
    expect(await screen.findByTestId('careplan')).toBeTruthy(); // 直接接續下一流程
    expect(keyOf(2)).toBe(keyOf(1)); // 成功該次 barthel 仍沿用同鍵(idem 失敗未換)
  });
});

describe('i18n Wave2-C：AssessmentPage 切語言 fallback 與巴氏分數 wire 不變', () => {
  // distinct-en：巴氏 item/選項/enum 顯示 label 明顯 ≠ wire（分數/中文 enum），才能證 value 取自 wire。
  function installDistinctEn() {
    const items = Object.fromEntries(BARTHEL_ITEMS.map((it) => [it.key, `IT_${it.key}`]));
    const opts = Object.fromEntries(
      BARTHEL_ITEMS.map((it) => [it.key, Object.fromEntries(it.options.map((o) => [o.value, `OPT_${it.key}_${o.value}`]))]),
    );
    // enums.cms/disability 也給 distinct label（≠中文 wire），才能證 CMS/身障 value 非由 t() 派生。
    const cms = Object.fromEntries(CMS_LEVELS.map((v, i) => [v, `ENCMS_${i}`]));
    const disability = Object.fromEntries(DISABILITY_DEGREES.map((v, i) => [v, `ENDIS_${i}`]));
    i18n.addResourceBundle('en', 'translation', { assessment: { items, opts }, enums: { cms, disability } }, true, true);
  }
  function resetEn() {
    i18n.removeResourceBundle('en', 'translation');
    i18n.addResourceBundle('en', 'translation', {}, true, true);
  }

  it('切 en（空殼）→ 標題/按鈕仍中文(fallback)、innerHTML 無 raw assessment./enums./common. key、無 {{}}', async () => {
    renderAt('/cases/pat-1/assess');
    await screen.findByLabelText('進食');
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '開案後評估' })).toBeTruthy();
      expect(screen.getByRole('button', { name: '送出評估' })).toBeTruthy();
      const html = document.body.innerHTML;
      expect(html).not.toMatch(/assessment\.[a-zA-Z]/);
      expect(html).not.toMatch(/enums\.[a-zA-Z]/);
      expect(html).not.toMatch(/common\.[a-zA-Z]/);
      expect(html).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 鐵規A：label≠wire 語系下，巴氏選項 value 恆為分數 wire、CMS value 恆為中文 wire', async () => {
    renderAt('/cases/pat-1/assess');
    await screen.findByLabelText('進食');
    try {
      installDistinctEn();
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      for (const it of BARTHEL_ITEMS) {
        const sel = screen.getByLabelText(`IT_${it.key}`) as HTMLSelectElement; // 顯示已翻成 distinct en
        const opts = Array.from(sel.options).filter((o) => o.value !== ''); // 去 placeholder
        expect(opts.map((o) => o.value)).toEqual(it.options.map((o) => o.value)); // value 恆為分數 wire（0/5/10/15）
        // 每項 label 必為 distinct-en（證明 label 全走 t()；擋 label:o.label 或只翻部分）
        expect(opts.map((o) => o.textContent)).toEqual(it.options.map((o) => `OPT_${it.key}_${o.value}`));
      }
      // CMS/身障：value 必為完整中文 wire 陣列；label 必為完整 distinct-en 陣列（精確、非 .some()）。
      const cms = screen.getByLabelText('CMS 失能等級') as HTMLSelectElement;
      const cmsOpts = Array.from(cms.options).filter((o) => o.value !== '');
      expect(cmsOpts.map((o) => o.value)).toEqual([...CMS_LEVELS]);
      expect(cmsOpts.map((o) => o.textContent)).toEqual(CMS_LEVELS.map((_, i) => `ENCMS_${i}`));
      const dis = screen.getByLabelText('身障程度') as HTMLSelectElement;
      const disOpts = Array.from(dis.options).filter((o) => o.value !== '');
      expect(disOpts.map((o) => o.value)).toEqual([...DISABILITY_DEGREES]);
      expect(disOpts.map((o) => o.textContent)).toEqual(DISABILITY_DEGREES.map((_, i) => `ENDIS_${i}`));
    } finally {
      resetEn();
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('巴氏 locale items/opts 與 hook BARTHEL_ITEMS 顯示等價＋鍵雙向一致（防漂移）', () => {
    const hookKeys = BARTHEL_ITEMS.map((it) => it.key).sort();
    expect(Object.keys(zhHant.assessment.items).sort()).toEqual(hookKeys);
    expect(Object.keys(zhHant.assessment.opts).sort()).toEqual(hookKeys); // opts 外層 key 雙向一致（擋多餘 item key）
    for (const it of BARTHEL_ITEMS) {
      expect((zhHant.assessment.items as Record<string, string>)[it.key]).toBe(it.label); // 顯示等價
      const optMap = (zhHant.assessment.opts as Record<string, Record<string, string>>)[it.key];
      expect(Object.keys(optMap).sort()).toEqual(it.options.map((o) => o.value).sort()); // 選項鍵雙向一致
      for (const o of it.options) expect(optMap[o.value]).toBe(o.label); // 選項顯示等價
    }
  });
});

// ───────────────────────── (B) 評估結果呈現模組 ─────────────────────────
describe('🔴 CMS 碼鏡像 drift（直接綁 backend SSOT）', () => {
  it('10 碼↔顯示＝讀 backend assessment-codes.ts 比對（backend 變更即紅、非硬編）', () => {
    const backendSrc = readFileSync(
      resolve(process.cwd(), '../backend/src/assessment/assessment-codes.ts'),
      'utf8',
    );
    const pairs: [string, string][] = [];
    const re = /'(CMSLevel-[0-9a-f]+)',\s*\/\/\s*(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(backendSrc))) pairs.push([m[1], m[2]]);
    expect(pairs.length).toBe(10); // backend 確有 10 碼
    expect(CMS_LEVEL_MAP.map((x) => [x.code, x.display])).toEqual(pairs); // 前端鏡像＝backend SSOT
  });
  it('系統/型別常數對齊', () => {
    expect(ASSESSMENT_SYSTEM).toBe('https://fhir.ltcs-ng.tw/CodeSystem/AssessmentType');
    expect(CMS_LEVEL_SYSTEM).toBe('https://fhir.ltcs-ng.tw/CodeSystem/CMSLevel');
    expect(BARTHEL_CODE).toBe('barthel');
    expect(CMS_CODE).toBe('cms');
  });
  it('cmsLevelCode/Display 來回；未知→null（不捏造）', () => {
    expect(cmsLevelCode('第4級')).toBe('CMSLevel-4b229d07');
    expect(cmsLevelDisplay('CMSLevel-4b229d07')).toBe('第4級');
    expect(cmsLevelCode('第99級')).toBeNull();
    expect(cmsLevelDisplay('CMSLevel-deadbeef')).toBeNull();
  });
});

describe('toResults 解析', () => {
  it('mock → barthel 趨勢(3 點升冪)＋CMS 歷史(2 筆、顯示鏡像)', () => {
    const r = toResults(ASSESSMENT_RESULTS_MOCK);
    expect(r.barthel).toBeTruthy();
    expect(r.barthel!.points.map((p) => p.value)).toEqual([55, 70, 85]);
    expect(r.barthel!.unit).toBe('score');
    expect(r.cms.map((c) => c.display)).toEqual(['第5級', '第4級']);
  });
  it('空輸入 → barthel null、cms 空', () => {
    const r = toResults([]);
    expect(r.barthel).toBeNull();
    expect(r.cms).toEqual([]);
  });
  it('🔴 未知 CMS 碼 → 不收（fail-closed，不原樣顯示假成功）', () => {
    const obs: Record<string, unknown>[] = [{
      resourceType: 'Observation',
      code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
      valueCodeableConcept: { coding: [{ system: CMS_LEVEL_SYSTEM, code: 'CMSLevel-cafebabe' }] },
      effectiveDateTime: '2026-01-01',
    }];
    expect(toResults(obs).cms).toEqual([]);
  });
  it('多 coding：已知 CMSLevel 碼非第一個仍被採用', () => {
    const obs: Record<string, unknown>[] = [{
      resourceType: 'Observation',
      code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
      valueCodeableConcept: { coding: [{ code: 'other-x' }, { system: CMS_LEVEL_SYSTEM, code: 'CMSLevel-4b229d07' }] },
      effectiveDateTime: '2026-01-01',
    }];
    expect(toResults(obs).cms.map((c) => c.display)).toEqual(['第4級']);
  });
});

describe('🔴 fetchAssessmentResults 去敏守衛（非 opaque 零查詢）', () => {
  it.each(['王大明', 'a/b', 'a?x', 'Alice Wang'])('非 opaque「%s」→ 拋錯且零查詢', async (id) => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    try {
      await expect(fetchAssessmentResults(id)).rejects.toThrow();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('🟢 fetchAssessmentResults live 請求形狀＋回應解析（整合 task2 接真讀路徑）', () => {
  it('組正確 /fhir/Observation 查詢(encoded subject + _sort + _count)、credentials/Accept，回應 Bundle→toResults', async () => {
    const bundle = {
      resourceType: 'Bundle',
      entry: [
        { resource: { resourceType: 'Observation', code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] }, effectiveDateTime: '2026-01-01', valueQuantity: { value: 80, unit: 'score' } } },
        { resource: { resourceType: 'Observation', code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] }, effectiveDateTime: '2026-01-01', valueCodeableConcept: { coding: [{ system: CMS_LEVEL_SYSTEM, code: CMS_LEVEL_MAP[0].code }] } } },
      ],
    };
    const spy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => bundle });
    vi.stubGlobal('fetch', spy);
    try {
      const r = await fetchAssessmentResults('pat-1');
      const [url, opts] = spy.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
      expect(String(url)).toContain('/fhir/Observation?subject=Patient/pat-1'); // encoded opaque subject
      expect(String(url)).toContain('_sort=date');
      expect(String(url)).toContain('_count=200');
      expect(opts.credentials).toBe('include'); // httpOnly cookie
      expect(String(opts.headers.Accept)).toContain('fhir+json');
      expect(r.barthel?.points[0].value).toBe(80); // 回應解析：Barthel 趨勢
      expect(r.cms).toHaveLength(1); // 回應解析：CMS 等級歷史（已知碼）
      expect(r.cms[0].code).toBe(CMS_LEVEL_MAP[0].code);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function renderResults(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cases/:id/assessment-results" element={<AssessmentResultsPage />} />
        <Route path="/cases/:id" element={<div data-testid="detail">detail</div>} />
        <Route path="/cases" element={<div data-testid="list">list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AssessmentResultsPage 守衛/渲染/i18n', () => {
  it('非 opaque id → 導回清單、不渲染', () => {
    renderResults('/cases/王大明/assessment-results');
    expect(screen.getByTestId('list')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '評估結果' })).toBeNull();
  });

  it('opaque id → mock 渲染：標題＋巴氏趨勢圖＋CMS 等級表；無真名', async () => {
    await act(async () => {
      renderResults('/cases/pat-1/assessment-results');
      await Promise.resolve();
    });
    expect(await screen.findByRole('heading', { name: '評估結果' })).toBeTruthy();
    expect(await screen.findByRole('img')).toBeTruthy();
    const cmsTable = screen.getByLabelText('CMS 照顧管理等級歷史') as HTMLTableElement;
    expect(within(cmsTable).getByText('第4級')).toBeTruthy();
    expect(screen.queryByText(/王大明|林志明/)).toBeNull();
  });

  it('切 en（空殼）→ chrome 回退中文、無 raw assessmentResults. key', async () => {
    await act(async () => {
      renderResults('/cases/pat-1/assessment-results');
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: '評估結果' });
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '評估結果' })).toBeTruthy();
      expect(document.body.innerHTML).not.toMatch(/assessmentResults\.[a-zA-Z]/);
      expect(document.body.innerHTML).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });
});
