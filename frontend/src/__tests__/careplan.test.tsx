// Batch4 照護計畫測試（FB4-1 驗證、FB4-2 去敏 roster/opaque/團隊白名單、FB4-3 fail-closed、CarePlanPage 畫面/導回）。
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { validateCarePlan, isCarePlanValid } from '../state/useCarePlanForm';
import type { CarePlanForm } from '../state/useCarePlanForm';
import { submitCarePlan } from '../api/careplan';
import { isOpaquePatientId } from '../api/fhir';
import { CARE_TEAM_ROSTER, isRosterMember, isOpaqueRosterId } from '../data/careTeamRoster';
import CarePlanPage from '../pages/CarePlanPage';
import i18n from '../i18n';
import { zhHant } from '../i18n/locales/zh-Hant';
// (B) 照顧計畫檢視模組（同域、合併於本檔避免 sibling 測試檔）
import { toCarePlanView, fetchCarePlanView } from '../api/carePlanView';
import { CARE_PLAN_VIEW_MOCK } from '../data/carePlanViewMock';
import CarePlanViewPage from '../pages/CarePlanViewPage';

function validForm(over: Partial<CarePlanForm> = {}): CarePlanForm {
  return {
    title: '居家復能計畫',
    goals: [{ key: 'g1', text: '三個月內可自行進食' }],
    tasks: [{ key: 't1', text: '每日復健運動', assigneeId: 'prac-7f3a' }],
    teamIds: ['prac-22b9'],
    ...over,
  };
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
        <Route path="/cases/:id/careplan" element={<CarePlanPage />} />
        <Route path="/cases/:id/schedule" element={<div data-testid="schedule">schedule</div>} />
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

describe('FB4-1 validateCarePlan', () => {
  it('空表（無標題、空目標）→ 報錯', () => {
    const e = validateCarePlan({ title: '', goals: [{ key: 'g1', text: '' }], tasks: [], teamIds: [] });
    expect(e.title).toBeTruthy();
    expect(e.goals).toBeTruthy();
  });
  it('完整有效 → true', () => {
    expect(isCarePlanValid(validForm())).toBe(true);
  });
  it('活動缺描述或未指派合法人員 → 報錯', () => {
    expect(validateCarePlan(validForm({ tasks: [{ key: 't1', text: '', assigneeId: 'prac-7f3a' }] })).tasks?.t1).toBeTruthy();
    expect(validateCarePlan(validForm({ tasks: [{ key: 't1', text: '復健', assigneeId: '' }] })).tasks?.t1).toBeTruthy();
    expect(validateCarePlan(validForm({ tasks: [{ key: 't1', text: '復健', assigneeId: '王大明' }] })).tasks?.t1).toBeTruthy();
  });
  it('團隊含非 roster 成員（注入真名/非法 id）→ 報錯', () => {
    expect(validateCarePlan(validForm({ teamIds: ['prac-22b9', '王大明'] })).team).toBeTruthy();
  });
  it('活動 key=__proto__（原型注入）→ 錯誤不被吞、驗證不過', () => {
    const f = validForm({ tasks: [{ key: '__proto__', text: '復健', assigneeId: '王大明' }] });
    expect(validateCarePlan(f).tasks?.['__proto__']).toBeTruthy();
    expect(isCarePlanValid(f)).toBe(false);
  });
  it('🔴 整合 task 1 分層正解：前端守衛＝語法層（防注入/CJK）；真名辨識歸後端 compartment', () => {
    // 語法層 fail-closed：注入字元/底線/CJK/路徑穿越一律擋（防真名或惡意字串進 URL）。
    expect(isOpaquePatientId('Alice_Wang')).toBe(false); // 底線非 server 字符集
    expect(isOpaquePatientId('王大明')).toBe(false); // CJK
    expect(isOpaquePatientId('../etc/passwd')).toBe(false); // 路徑穿越
    expect(isOpaquePatientId('a/b?x=1')).toBe(false); // 注入字元
    // server 字符集合法 id（含 fixtures 的 pat-A1，及看似名字的 pat-AliceWang）＝語法通過；
    // 「id 不得是真名」由後端 opaque token 鑄造＋patient-compartment（非本人 403）保證，前端不以正則辨識名字。
    expect(isOpaquePatientId('pat-A1')).toBe(true); // fixtures 合法 seed id，不得誤擋
    expect(isOpaquePatientId('pat-AliceWang')).toBe(true); // 語法合法 → 交後端語意層把關
  });
});

describe('FB4-2/FB4-3 submitCarePlan 去敏 + fail-closed', () => {
  it('綁定 caseId 非 opaque（真名）→ 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    await expect(submitCarePlan('王大明', validForm())).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('表單未通過驗證 → 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    await expect(submitCarePlan('pat-1', validForm({ title: '' }))).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('後端 503 → 拋錯；非 opaque carePlanId → 拋錯', async () => {
    stubFetch({ ok: false, status: 503, json: async () => ({}) });
    await expect(submitCarePlan('pat-1', validForm())).rejects.toThrow();
    stubFetch({ ok: true, status: 201, json: async () => ({ carePlanId: '王大明' }) });
    await expect(submitCarePlan('pat-1', validForm())).rejects.toThrow();
  });
  it('後端 403（BUNDLE_SHAPE_REJECTED / CROSS_PATIENT）→ 拋錯、fail-closed（不假成功）', async () => {
    for (const code of ['BUNDLE_SHAPE_REJECTED', 'CROSS_PATIENT']) {
      const fn = stubFetch({ ok: false, status: 403, json: async () => ({ code }) });
      await expect(submitCarePlan('pat-1', validForm())).rejects.toThrow();
      expect(fn).toHaveBeenCalled(); // 有打後端、但 !ok → 拋錯
    }
  });
  it('mock-first：DEV FORCE_MOCK=true → 模擬原子建立成功、不打後端', async () => {
    vi.resetModules();
    vi.doMock('../config', () => ({ API_BASE: '/api', FORCE_MOCK: true, NO_FALLBACK: false, DISPLAY_MASK_NAMES: true, MOCK_MODE: 'true' }));
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({}) });
    try {
      const mod = await import('../api/careplan');
      const r = await mod.submitCarePlan('pat-1', validForm());
      expect(r.created).toBe(true);
      expect(fn).not.toHaveBeenCalled(); // mock-first：不打後端
    } finally {
      vi.doUnmock('../config');
      vi.resetModules();
    }
  });
  it.each([
    ['布林 false（F2 真 fail-open 正解）', { carePlanId: 'cp-1', created: false }],
    ['字串 yes', { carePlanId: 'cp-1', created: 'yes' }],
    ['缺漏', { carePlanId: 'cp-1' }],
    ['數字 1', { carePlanId: 'cp-1', created: 1 }],
  ])('2xx 但 created %s（非 true）→ 拋錯（fail-closed：未確認建立不算成功）', async (_l, body) => {
    stubFetch({ ok: true, status: 201, json: async () => body });
    await expect(submitCarePlan('pat-1', validForm())).rejects.toThrow();
  });
  it('__proto__ 注入活動 → submit 拋錯、不送（驗證擋）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, carePlanId: 'cp-1' }) });
    const tampered = validForm({ tasks: [{ key: '__proto__', text: '復健', assigneeId: '王大明' }] });
    await expect(submitCarePlan('pat-1', tampered)).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('成功 → body 只含 opaque roster id/非空目標；created===true 嚴格；不送 Idempotency-Key（F1 非冪等）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, carePlanId: 'cp-1' }) });
    const r = await submitCarePlan('pat-1', validForm({ goals: [{ key: 'g1', text: '目標A' }, { key: 'g2', text: '' }] }));
    expect(r.carePlanId).toBe('cp-1');
    expect(r.created).toBe(true);
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toContain('/careplan/case'); // 整合 task3：原子聚合端點
    expect(opts.credentials).toBe('include');
    // 🔴 F1：後端非冪等 → 前端不得送 Idempotency-Key（移除假去重假設）
    expect(opts.headers['Idempotency-Key']).toBeUndefined();
    const body = JSON.parse(String(opts.body));
    expect(body.caseId).toBe('pat-1');
    expect(body.goals).toEqual(['目標A']); // 空目標被濾除
    expect(body.tasks[0].assigneeId).toBe('prac-7f3a');
    expect(body.teamIds).toEqual(['prac-22b9']);
    // 全身 body 不含真名字樣
    expect(JSON.stringify(body)).not.toContain('王');
    // 🔴 只新建：送聚合輸入、不前端自組 Bundle、不送 client resource.id/conditional
    expect(JSON.stringify(body)).not.toContain('resourceType');
    expect(JSON.stringify(body)).not.toContain('entry');
    expect(body.id).toBeUndefined();
    expect(body.ifNoneExist).toBeUndefined();
  });

  // F1（Stage4）：後端 /careplan/case 為非冪等，前端移除 Idempotency-Key 與「內容去重」假設；
  //   原「同內容同鍵／抗碰撞」冪等鍵測試隨機制移除而刪除（語意不再成立）。
});

describe('CarePlanPage 畫面/去敏/導回', () => {
  it('渲染各區、團隊以英碼顯示（無真名）', () => {
    renderAt('/cases/pat-1/careplan');
    expect(screen.getByText('照護計畫')).toBeTruthy();
    expect(screen.getByLabelText('計畫標題')).toBeTruthy();
    expect(screen.getByText('照護目標')).toBeTruthy();
    expect(screen.getByText('照護團隊')).toBeTruthy();
    expect(screen.getByText(/CG-7F3A/)).toBeTruthy(); // 人員以英碼顯示
  });
  it('未完成就送出 → 提示、不發請求（fail-closed）', () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    renderAt('/cases/pat-1/careplan');
    fireEvent.submit(screen.getByLabelText('照護計畫表單'));
    expect(screen.getByText(/尚有項目需完成/)).toBeTruthy();
    expect(fn).not.toHaveBeenCalled();
  });
  it('新增目標 → 多一列目標輸入', () => {
    renderAt('/cases/pat-1/careplan');
    expect(screen.getByLabelText('目標 1')).toBeTruthy();
    expect(screen.queryByLabelText('目標 2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ 新增目標' }));
    expect(screen.getByLabelText('目標 2')).toBeTruthy();
  });
  it('去敏守衛：route id 為真名 → replace 導回清單、不回顯', () => {
    renderAt('/cases/王大明/careplan');
    expect(screen.getByTestId('list')).toBeTruthy();
    expect(screen.queryByLabelText('照護計畫表單')).toBeNull();
    expect(screen.queryByText('王大明')).toBeNull();
  });
  it('指派未選 → 送出後 assignee select 顯示 aria-invalid（Codex R2 m1）', () => {
    renderAt('/cases/pat-1/careplan');
    fireEvent.change(screen.getByLabelText('計畫標題'), { target: { value: '計畫A' } });
    fireEvent.change(screen.getByLabelText('目標 1'), { target: { value: '目標X' } });
    fireEvent.click(screen.getByRole('button', { name: '+ 新增活動' }));
    fireEvent.change(screen.getByLabelText('活動 1'), { target: { value: '復健' } }); // 有描述、未指派
    fireEvent.submit(screen.getByLabelText('照護計畫表單'));
    expect(screen.getByLabelText('指派人員 1').getAttribute('aria-invalid')).toBe('true');
  });
  it('新增/移除活動 → 動態列增減', () => {
    renderAt('/cases/pat-1/careplan');
    expect(screen.queryByLabelText('活動 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ 新增活動' }));
    expect(screen.getByLabelText('活動 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除活動 1' }));
    expect(screen.queryByLabelText('活動 1')).toBeNull();
  });
  it('頁面層：填妥送出失敗(503) 不導頁、不洩技術訊息；成功後進入排班', async () => {
    let resp: { ok: boolean; status: number; json: () => Promise<unknown> } = { ok: false, status: 503, json: async () => ({}) };
    const fetchFn = vi.fn(() => Promise.resolve(resp));
    vi.stubGlobal('fetch', fetchFn);
    renderAt('/cases/pat-1/careplan');
    fireEvent.change(screen.getByLabelText('計畫標題'), { target: { value: '居家復能計畫' } });
    fireEvent.change(screen.getByLabelText('目標 1'), { target: { value: '可自行進食' } });
    const submit = async () => {
      await act(async () => {
        fireEvent.submit(screen.getByLabelText('照護計畫表單'));
      });
    };
    await submit(); // 503
    // 🔴 不洩技術訊息：畫面不得出現後端狀態碼/錯誤碼（錯誤路徑→通用錯誤）
    expect(document.body.textContent ?? '').not.toContain('503');
    expect(document.body.textContent ?? '').not.toMatch(/BUNDLE_SHAPE_REJECTED|CROSS_PATIENT|careplan 5/);
    expect(screen.queryByTestId('detail')).toBeNull(); // 失敗不導頁
    // F1：非冪等，前端不送 Idempotency-Key（每次請求 headers 皆無此鍵）
    for (const call of fetchFn.mock.calls) {
      expect((call[1] as { headers: Record<string, string> }).headers['Idempotency-Key']).toBeUndefined();
    }
    resp = { ok: true, status: 201, json: async () => ({ created: true, carePlanId: 'cp-9' }) };
    await submit();
    expect(await screen.findByTestId('schedule')).toBeTruthy(); // 直接接續下一流程
  });

  it('🔴 F2 真 fail-open 正解：2xx 但 created:false → 顯通用錯誤、表單值保留、未 reset、不導頁', async () => {
    const fetchFn = vi.fn(() => Promise.resolve({ ok: true, status: 201, json: async () => ({ created: false, carePlanId: 'cp-1' }) }));
    vi.stubGlobal('fetch', fetchFn);
    renderAt('/cases/pat-1/careplan');
    const titleInput = screen.getByLabelText('計畫標題') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '居家復能計畫' } });
    fireEvent.change(screen.getByLabelText('目標 1'), { target: { value: '可自行進食' } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('照護計畫表單'));
    });
    expect(screen.queryByTestId('detail')).toBeNull(); // created:false 不得當成功導頁
    // 🔴 顯示通用錯誤（擋「日後刪 setErr 仍假綠」）
    expect(screen.getByText(zhHant.careplan.errGeneric)).toBeTruthy();
    // 🔴 表單值保留、未 reset（擋「錯誤時誤呼叫 cp.reset()」）
    expect((screen.getByLabelText('計畫標題') as HTMLInputElement).value).toBe('居家復能計畫');
    expect(document.body.textContent ?? '').not.toContain('cp-1'); // 不洩回應內部識別
  });
});

describe('i18n Wave2-D：CarePlanPage 切語言 fallback 與 roster 去敏不進 i18n', () => {
  // distinct-en：只覆寫 careplan chrome，證明 roster 英碼/角色不受 i18n 影響。
  function installDistinctEn() {
    i18n.addResourceBundle('en', 'translation', { careplan: { title: 'EN_PLAN', submit: 'EN_SUBMIT' } }, true, true);
  }
  function resetEn() {
    i18n.removeResourceBundle('en', 'translation');
    i18n.addResourceBundle('en', 'translation', {}, true, true);
  }

  it('切 en（空殼）→ 標題/按鈕仍中文(fallback)、含動態 task/remove 面皆無 raw careplan./common. key、無 {{}}', async () => {
    renderAt('/cases/pat-1/careplan');
    await screen.findByLabelText('照護計畫表單');
    // 先渲染動態面：新增活動(→活動/指派/移除活動)、新增第2目標(→移除目標)，才能驗這些 surfaces 的 key。
    fireEvent.click(screen.getByRole('button', { name: '+ 新增活動' }));
    fireEvent.click(screen.getByRole('button', { name: '+ 新增目標' }));
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '照護計畫' })).toBeTruthy();
      expect(screen.getByRole('button', { name: '送出照護計畫' })).toBeTruthy();
      // 動態面確有渲染（活動label/指派/移除按鈕），再驗無 raw key
      expect(screen.getByLabelText('活動 1')).toBeTruthy();
      expect(screen.getAllByLabelText(/指派人員/).length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText(/移除活動/).length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText(/移除目標/).length).toBeGreaterThan(0);
      const html = document.body.innerHTML;
      expect(html).not.toMatch(/careplan\.[a-zA-Z]/);
      expect(html).not.toMatch(/common\.[a-zA-Z]/);
      expect(html).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 去敏：distinct-en 下 roster 英碼別名/角色不進 i18n（原樣顯示）、指派 option value=opaque id', async () => {
    renderAt('/cases/pat-1/careplan');
    await screen.findByLabelText('照護計畫表單');
    fireEvent.click(screen.getByRole('button', { name: '+ 新增活動' })); // 新增一個活動列才有指派下拉
    try {
      installDistinctEn();
      await act(async () => {
        await i18n.changeLanguage('en'); // chrome 翻成 EN_PLAN/EN_SUBMIT，但 roster 不受影響
      });
      // 指派下拉：逐一綁定 option 斷言 value=opaque id 且 label=roster 原值（擋「option label 被翻譯/破壞」變異）
      const assignee = screen.getAllByLabelText(/指派人員/)[0] as HTMLSelectElement;
      const realOpts = Array.from(assignee.options).filter((o) => o.value !== '');
      expect(realOpts.map((o) => o.value)).toEqual(CARE_TEAM_ROSTER.map((m) => m.id)); // value=opaque id
      expect(realOpts.map((o) => o.textContent)).toEqual(
        CARE_TEAM_ROSTER.map((m) => `${m.alias} · ${m.roleLabel}`), // label=roster 原值（未進 i18n/未翻譯）
      );
      // roster（Practitioner）id 自成 id-space：用 roster 專屬守衛驗，不混用病患 id 守衛（整合 task1 收緊後 patient 守衛拒 prac- 碼）
      // 獨立格式(isOpaqueRosterId)＋成員白名單(isRosterMember) 雙驗：擋未來把 roster id 改成真名（Codex Minor，不以同集合自證）
      for (const o of realOpts) {
        expect(isOpaqueRosterId(o.value)).toBe(true); // 格式＝prac-<hex>，不含真名
        expect(isRosterMember(o.value)).toBe(true); // 且在白名單內
      }
      // 團隊 checkbox 區：scope 到 fieldset，逐一精確斷言 aria-label 與可見文字（擋 checkbox 專屬破壞）
      const teamGroup = screen.getByRole('group', { name: '照護團隊成員（代號）' });
      for (const m of CARE_TEAM_ROSTER) {
        const cb = within(teamGroup).getByLabelText(`${m.alias} ${m.roleLabel}`) as HTMLInputElement; // aria-label 精確
        expect(cb.type).toBe('checkbox');
        // 可見角色文字（僅限團隊區）＋實際可見：元素與其祖先皆非 hidden（無 jest-dom 的等效可見性斷言）
        const roleText = within(teamGroup).getByText(`${m.alias} · ${m.roleLabel}`) as HTMLElement;
        expect(roleText.closest('[hidden]')).toBeNull();
      }
    } finally {
      resetEn();
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });
});

// ───────────────────────── (B) 照顧計畫檢視模組 ─────────────────────────
describe('toCarePlanView 解析（去敏：人員走 roster 英碼）', () => {
  it('mock → plan/goals/tasks(英碼)/team(英碼+角色)', () => {
    const v = toCarePlanView(CARE_PLAN_VIEW_MOCK);
    expect(v.plan).toEqual({ title: '居家復能照護計畫', status: 'active' });
    expect(v.goals.map((g) => g.text)).toEqual(['三個月內可自行進食', '維持下肢行動能力']);
    expect(v.tasks.map((t) => t.text)).toEqual(['每日復健運動', '每週物理治療評估']);
    expect(v.tasks.map((t) => t.assigneeAlias)).toEqual(['CG-7F3A', 'PT-4C08']); // Practitioner/prac-id→roster 英碼
    expect(v.team.map((m) => `${m.alias}·${m.roleLabel}`)).toEqual(['CG-7F3A·照服員', 'CM-22B9·個管師', 'RN-91DE·護理師']);
  });
  it('🔴 去敏：名單外 Practitioner → Task 指派顯示 — ；CareTeam 成員不顯示（不渲染未知/真名）', () => {
    const res: Record<string, unknown>[] = [
      { resourceType: 'Task', status: 'requested', intent: 'order', for: { reference: 'Patient/pat-1' }, owner: { reference: 'Practitioner/王大明' }, description: '活動' },
      { resourceType: 'CareTeam', status: 'active', subject: { reference: 'Patient/pat-1' }, participant: [{ member: { reference: 'Practitioner/王大明' } }] },
    ];
    const v = toCarePlanView(res);
    expect(v.tasks[0].assigneeAlias).toBe('—'); // 名單外→—，不顯真名
    expect(v.team).toEqual([]); // 名單外成員不渲染
  });
  it('空輸入 → 全空', () => {
    const v = toCarePlanView([]);
    expect(v.plan).toBeNull();
    expect(v.goals).toEqual([]);
    expect(v.tasks).toEqual([]);
    expect(v.team).toEqual([]);
  });
  it('🔴 嚴格 Practitioner 解析：裸 id（無 Practitioner/ 前綴）不當合法人員', () => {
    const res: Record<string, unknown>[] = [
      { resourceType: 'Task', status: 'requested', intent: 'order', for: { reference: 'Patient/pat-1' }, owner: { reference: 'prac-7f3a' }, description: '活動' },
      { resourceType: 'CareTeam', status: 'active', subject: { reference: 'Patient/pat-1' }, participant: [{ member: { reference: 'prac-22b9' } }] },
    ];
    const v = toCarePlanView(res);
    expect(v.tasks[0].assigneeAlias).toBe('—'); // 裸 id 非 Practitioner/<id> → —
    expect(v.team).toEqual([]);
  });
});

describe('carePlanView live 路徑（4 GET 承重）', () => {
  it('live：4 GET(credentials include + encoded patient)→合併解析正確', async () => {
    const calls: string[] = [];
    const mk = (resources: unknown[]) => ({ ok: true, status: 200, json: async () => ({ resourceType: 'Bundle', entry: resources.map((r) => ({ resource: r })) }) });
    vi.stubGlobal('fetch', vi.fn((url: string, opts: RequestInit) => {
      calls.push(String(url));
      expect(opts.credentials).toBe('include');
      const u = String(url);
      if (u.includes('/CarePlan')) return Promise.resolve(mk([{ resourceType: 'CarePlan', title: 'P', status: 'active' }]));
      if (u.includes('/Goal')) return Promise.resolve(mk([{ resourceType: 'Goal', description: { text: 'G' } }]));
      if (u.includes('/Task')) return Promise.resolve(mk([{ resourceType: 'Task', description: 'T', owner: { reference: 'Practitioner/prac-7f3a' } }]));
      if (u.includes('/CareTeam')) return Promise.resolve(mk([{ resourceType: 'CareTeam', participant: [{ member: { reference: 'Practitioner/prac-22b9' } }] }]));
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
    }));
    try {
      const v = await fetchCarePlanView('pat-1');
      expect(v.plan).toEqual({ title: 'P', status: 'active' });
      expect(v.goals).toEqual([{ text: 'G' }]);
      expect(v.tasks).toEqual([{ text: 'T', assigneeAlias: 'CG-7F3A' }]);
      expect(v.team).toEqual([{ alias: 'CM-22B9', roleLabel: '個管師' }]);
      expect(calls.length).toBe(4); // CarePlan/Goal/Task/CareTeam 各一
      expect(calls.every((c) => c.includes('Patient/pat-1'))).toBe(true); // encoded subject/for
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('🔴 fetchCarePlanView 去敏守衛（非 opaque 零查詢）', () => {
  it.each(['王大明', 'a/b', 'a?x', 'Alice Wang'])('非 opaque「%s」→ 拋錯且零查詢', async (pid) => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    try {
      await expect(fetchCarePlanView(pid)).rejects.toThrow();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function renderView(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cases/:id/careplan-view" element={<CarePlanViewPage />} />
        <Route path="/cases/:id" element={<div data-testid="detail">detail</div>} />
        <Route path="/cases" element={<div data-testid="list">list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CarePlanViewPage 守衛/渲染/i18n', () => {
  it('非 opaque id → 導回清單、不渲染', () => {
    renderView('/cases/王大明/careplan-view');
    expect(screen.getByTestId('list')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '照顧計畫' })).toBeNull();
  });

  it('opaque id → mock 渲染：計畫/目標/活動(英碼)/團隊；無真名', async () => {
    await act(async () => {
      renderView('/cases/pat-1/careplan-view');
      await Promise.resolve();
    });
    expect(await screen.findByRole('heading', { name: '照顧計畫' })).toBeTruthy();
    expect(screen.getByText('居家復能照護計畫')).toBeTruthy();
    expect(screen.getByText('三個月內可自行進食')).toBeTruthy();
    const taskTable = screen.getByLabelText('活動與指派人員') as HTMLTableElement;
    expect(within(taskTable).getByText('CG-7F3A')).toBeTruthy(); // 指派英碼
    expect(screen.getByText('CG-7F3A · 照服員')).toBeTruthy(); // 團隊英碼+角色
    expect(screen.queryByText(/王大明|林志明/)).toBeNull();
  });

  it('切 en（空殼）→ chrome 回退中文、無 raw carePlanView. key', async () => {
    await act(async () => {
      renderView('/cases/pat-1/careplan-view');
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: '照顧計畫' });
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '照顧計畫' })).toBeTruthy();
      expect(document.body.innerHTML).not.toMatch(/carePlanView\.[a-zA-Z]/);
      expect(document.body.innerHTML).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });
});
