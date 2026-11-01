// Batch5 排班/派工/交班測試（FB5-1 驗證、FB5-2 去敏 roster/opaque、FB5-3 fail-closed、SchedulePage 畫面/導回）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { validateSchedule, isScheduleValid } from '../state/useScheduleForm';
import type { ScheduleForm } from '../state/useScheduleForm';
import { submitSchedule } from '../api/schedule';
import { CARE_TEAM_ROSTER, isRosterMember, isOpaqueRosterId } from '../data/careTeamRoster';
import SchedulePage from '../pages/SchedulePage';
import i18n from '../i18n';

function validForm(over: Partial<ScheduleForm> = {}): ScheduleForm {
  return { date: '2026-11-01', startTime: '09:00', endTime: '10:00', assigneeId: 'prac-7f3a', tasks: [], handover: '', ...over };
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
        <Route path="/cases/:id/schedule" element={<SchedulePage />} />
        <Route path="/cases/:id/service-records" element={<div data-testid="service-records">service-records</div>} />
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

describe('FB5-1 validateSchedule', () => {
  it('空表 → date/start/end/assignee 皆報錯', () => {
    const e = validateSchedule({ date: '', startTime: '', endTime: '', assigneeId: '', tasks: [], handover: '' });
    expect(e.date && e.startTime && e.endTime && e.assigneeId).toBeTruthy();
  });
  it('完整有效 → true', () => {
    expect(isScheduleValid(validForm())).toBe(true);
  });
  it('時間順序：結束<=開始 → 報錯', () => {
    expect(validateSchedule(validForm({ startTime: '10:00', endTime: '09:00' })).endTime).toBeTruthy();
    expect(validateSchedule(validForm({ startTime: '09:00', endTime: '09:00' })).endTime).toBeTruthy();
  });
  it('無效日曆日/時間格式 → 報錯', () => {
    expect(validateSchedule(validForm({ date: '2024-02-30' })).date).toBeTruthy();
    expect(validateSchedule(validForm({ startTime: '25:00' })).startTime).toBeTruthy();
  });
  it('派工缺描述或非 roster 指派 → 各欄報錯；__proto__ key 不被吞', () => {
    expect(validateSchedule(validForm({ tasks: [{ key: 't1', text: '', assigneeId: 'prac-7f3a' }] })).tasks?.t1?.text).toBeTruthy();
    expect(validateSchedule(validForm({ tasks: [{ key: 't1', text: '洗澡', assigneeId: '王大明' }] })).tasks?.t1?.assignee).toBeTruthy();
    const proto = validateSchedule(validForm({ tasks: [{ key: '__proto__', text: '洗澡', assigneeId: '王大明' }] }));
    expect(proto.tasks?.['__proto__']?.assignee).toBeTruthy();
  });
});

describe('FB5-2/FB5-3 submitSchedule 去敏 + fail-closed', () => {
  it('非 opaque caseId / 驗證不過 → 拋錯、不打後端', async () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    await expect(submitSchedule('王大明', validForm())).rejects.toThrow();
    await expect(submitSchedule('pat-1', validForm({ assigneeId: '' }))).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('503 / 非 opaque scheduleId / created 非布林 → 拋錯', async () => {
    stubFetch({ ok: false, status: 503, json: async () => ({}) });
    await expect(submitSchedule('pat-1', validForm())).rejects.toThrow();
    stubFetch({ ok: true, status: 201, json: async () => ({ scheduleId: '王大明', created: true }) });
    await expect(submitSchedule('pat-1', validForm())).rejects.toThrow();
    stubFetch({ ok: true, status: 201, json: async () => ({ scheduleId: 'sch-1', created: 'yes' }) });
    await expect(submitSchedule('pat-1', validForm())).rejects.toThrow();
  });
  it('成功 → body 只含 opaque roster id；credentials；內容導向冪等鍵；同內容同鍵/異內容異鍵', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-1' }) });
    const r = await submitSchedule('pat-1', validForm({ tasks: [{ key: 't1', text: '洗澡', assigneeId: 'prac-22b9' }], handover: '血壓偏高' }));
    expect(r.scheduleId).toBe('sch-1');
    expect(r.created).toBe(true);
    const [url, opts] = fn.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toContain('/schedule');
    expect(opts.credentials).toBe('include');
    expect(opts.headers['Idempotency-Key']).toMatch(/^sch-[0-9a-f]{64}$/); // SHA-256，無降級
    const body = JSON.parse(String(opts.body));
    expect(body.caseId).toBe('pat-1');
    expect(body.assigneeId).toBe('prac-7f3a');
    expect(body.tasks[0].assigneeId).toBe('prac-22b9');
    expect(JSON.stringify(body)).not.toContain('王');
  });
  it('冪等鍵內容導向：同內容同鍵、內容變換鍵（真比對）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-1' }) });
    await submitSchedule('pat-1', validForm()); // 內容 A
    await submitSchedule('pat-1', validForm()); // 內容 A（相同）
    await submitSchedule('pat-1', validForm({ startTime: '08:00' })); // 內容 B
    const k = (i: number) => (fn.mock.calls[i][1] as { headers: Record<string, string> }).headers['Idempotency-Key'];
    expect(k(0)).toBe(k(1)); // 同內容→同鍵
    expect(k(2)).not.toBe(k(0)); // 內容變→換鍵
  });
  it('非 roster 指派 → 驗證擋、submit 拋錯不送出（防注入）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-1' }) });
    await expect(submitSchedule('pat-1', validForm({ tasks: [{ key: 't1', text: '洗澡', assigneeId: '王大明' }] }))).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('opaque-shaped 但非 roster 的指派 id → 驗證擋（真白名單，非僅字元格式）', async () => {
    const fn = stubFetch({ ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-1' }) });
    // prac-deadbeef：格式合法(hex) 但不在 roster → 白名單須擋（Codex Minor：用真 hex 才能證「格式合法 yet 非成員」）。
    expect(isOpaqueRosterId('prac-deadbeef')).toBe(true); // 格式層通過
    expect(isRosterMember('prac-deadbeef')).toBe(false); // 但非成員
    await expect(submitSchedule('pat-1', validForm({ assigneeId: 'prac-deadbeef' }))).rejects.toThrow();
    expect(fn).not.toHaveBeenCalled();
  });
  it('無 crypto.subtle → fail-closed 拋錯（不以弱鍵送出）', async () => {
    vi.stubGlobal('crypto', {}); // 移除 subtle
    stubFetch({ ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-1' }) });
    await expect(submitSchedule('pat-1', validForm())).rejects.toThrow(/SHA-256|crypto/);
  });
});

describe('SchedulePage 畫面/去敏/導回', () => {
  it('渲染排班/派工/交班；人員以英碼顯示', () => {
    renderAt('/cases/pat-1/schedule');
    expect(screen.getByText('排班 / 派工 / 交班')).toBeTruthy();
    expect(screen.getByLabelText('排班日期')).toBeTruthy();
    expect(screen.getByText('派工')).toBeTruthy();
    expect(screen.getByText('交班')).toBeTruthy();
    expect(screen.getByText(/CG-7F3A/)).toBeTruthy();
  });
  it('未完成就送出 → 提示、不發請求（fail-closed）', () => {
    const fn = stubFetch({ ok: true, status: 200, json: async () => ({}) });
    renderAt('/cases/pat-1/schedule');
    fireEvent.submit(screen.getByLabelText('排班表單'));
    expect(screen.getByText(/尚有項目需完成/)).toBeTruthy();
    expect(fn).not.toHaveBeenCalled();
  });
  it('即時驗證：派工內容 blur（未送出）即顯錯', () => {
    renderAt('/cases/pat-1/schedule');
    fireEvent.click(screen.getByRole('button', { name: '+ 新增派工' }));
    fireEvent.blur(screen.getByLabelText('派工 1')); // 空內容 blur，未送出
    expect(screen.getByText('請填派工內容')).toBeTruthy();
  });
  it('派工指派未選 → 送出後錯誤綁對欄（select aria-invalid、內容欄不誤標）', () => {
    renderAt('/cases/pat-1/schedule');
    fireEvent.click(screen.getByRole('button', { name: '+ 新增派工' }));
    fireEvent.change(screen.getByLabelText('派工 1'), { target: { value: '洗澡' } }); // 內容 ok、未指派
    fireEvent.submit(screen.getByLabelText('排班表單'));
    expect(screen.getByLabelText('指派人員 1').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('派工 1').getAttribute('aria-invalid')).toBe('false'); // 內容欄不誤標
  });
  it('去敏守衛：route id 為真名 → replace 導回清單、不回顯', () => {
    renderAt('/cases/王大明/schedule');
    expect(screen.getByTestId('list')).toBeTruthy();
    expect(screen.queryByLabelText('排班表單')).toBeNull();
    expect(screen.queryByText('王大明')).toBeNull();
  });
  it('頁面層：填妥送出失敗(503) 不導頁；成功後進入床邊服務紀錄', async () => {
    let resp: { ok: boolean; status: number; json: () => Promise<unknown> } = { ok: false, status: 503, json: async () => ({}) };
    const fetchFn = vi.fn(() => Promise.resolve(resp));
    vi.stubGlobal('fetch', fetchFn);
    renderAt('/cases/pat-1/schedule');
    fireEvent.change(screen.getByLabelText('排班日期'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('開始時間 (HH:MM)'), { target: { value: '09:00' } });
    fireEvent.change(screen.getByLabelText('結束時間 (HH:MM)'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('排班人員'), { target: { value: 'prac-7f3a' } });
    const submit = async () => { await act(async () => { fireEvent.submit(screen.getByLabelText('排班表單')); }); };
    await submit();
    expect(screen.queryByTestId('detail')).toBeNull();
    resp = { ok: true, status: 201, json: async () => ({ created: true, scheduleId: 'sch-9' }) };
    await submit();
    expect(await screen.findByTestId('service-records')).toBeTruthy();
  });
});

describe('i18n Wave2-E：SchedulePage 切語言 fallback 與 roster 去敏不進 i18n', () => {
  function installDistinctEn() {
    i18n.addResourceBundle('en', 'translation', { schedule: { title: 'EN_SCHED', submit: 'EN_SUBMIT' } }, true, true);
  }
  function resetEn() {
    i18n.removeResourceBundle('en', 'translation');
    i18n.addResourceBundle('en', 'translation', {}, true, true);
  }

  it('切 en（空殼）→ 標題/按鈕仍中文(fallback)、含動態派工面皆無 raw schedule./common. key、無 {{}}', async () => {
    renderAt('/cases/pat-1/schedule');
    await screen.findByLabelText('排班表單');
    fireEvent.click(screen.getByRole('button', { name: '+ 新增派工' })); // 渲染派工/指派/移除派工 動態面
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '排班 / 派工 / 交班' })).toBeTruthy();
      expect(screen.getByRole('button', { name: '送出排班' })).toBeTruthy();
      expect(screen.getByLabelText('派工 1')).toBeTruthy();
      expect(screen.getByLabelText('指派人員 1')).toBeTruthy();
      expect(screen.getByLabelText('移除派工 1')).toBeTruthy();
      const html = document.body.innerHTML;
      expect(html).not.toMatch(/schedule\.[a-zA-Z]/);
      expect(html).not.toMatch(/common\.[a-zA-Z]/);
      expect(html).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 去敏：distinct-en 下 排班人員＋派工指派 兩下拉 option value=opaque roster id、label=roster 原值', async () => {
    renderAt('/cases/pat-1/schedule');
    await screen.findByLabelText('排班表單');
    fireEvent.click(screen.getByRole('button', { name: '+ 新增派工' }));
    try {
      installDistinctEn();
      await act(async () => {
        await i18n.changeLanguage('en'); // chrome 翻 EN_*，roster 不受影響
      });
      const selects = [
        screen.getByLabelText('排班人員') as HTMLSelectElement,
        screen.getByLabelText('指派人員 1') as HTMLSelectElement,
      ];
      for (const sel of selects) {
        const realOpts = Array.from(sel.options).filter((o) => o.value !== '');
        expect(realOpts.map((o) => o.value)).toEqual(CARE_TEAM_ROSTER.map((m) => m.id)); // value=opaque id
        expect(realOpts.map((o) => o.textContent)).toEqual(
          CARE_TEAM_ROSTER.map((m) => `${m.alias} · ${m.roleLabel}`), // label=roster 原值（未進 i18n）
        );
        // roster（Practitioner）id 自成 id-space：獨立格式＋白名單雙驗（Codex Minor，不以同集合自證）
        for (const o of realOpts) {
          expect(isOpaqueRosterId(o.value)).toBe(true);
          expect(isRosterMember(o.value)).toBe(true);
        }
      }
    } finally {
      resetEn();
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });

  it('🔴 結構契約(AST)：ASSIGNEE_OPTS 的 label 為純 roster 樣板、無任何函式呼叫（擋 t/i18n.t/defaultValue/helper/別名）', () => {
    // 輸出比對無法擋 i18n.t(key,{defaultValue:roster})（畫面相同）；字串黑名單可被 helper/別名繞過；
    // ASSIGNEE_OPTS 為 module 級、runtime spy 抓不到 → 用 TS AST 鎖死：label 值必為樣板字串且其中無 CallExpression。
    const src = readFileSync(resolve(process.cwd(), 'src/pages/SchedulePage.tsx'), 'utf8');
    const sf = ts.createSourceFile('SchedulePage.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    // 鎖定 const ASSIGNEE_OPTS = <初始化式>
    let init: ts.Expression | undefined;
    const findInit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'ASSIGNEE_OPTS') {
        init = node.initializer;
      }
      ts.forEachChild(node, findInit);
    };
    findInit(sf);
    // 必為 CARE_TEAM_ROSTER.map(cb)（確保就是在對 roster 做映射）
    expect(init && ts.isCallExpression(init)).toBe(true);
    const mapCall = init as ts.CallExpression;
    expect(mapCall.expression.getText()).toBe('CARE_TEAM_ROSTER.map');
    const cb = mapCall.arguments[0];
    expect(cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))).toBe(true);
    // 取 callback「直接回傳」的物件字面值（支援 expr-body 與 block+return）
    let body: ts.Node = (cb as ts.ArrowFunction).body;
    if (ts.isBlock(body)) {
      const ret = body.statements.find(ts.isReturnStatement);
      expect(ret && ret.expression).toBeTruthy();
      body = ret!.expression!;
    }
    while (ts.isParenthesizedExpression(body)) body = body.expression;
    expect(ts.isObjectLiteralExpression(body)).toBe(true);
    const obj = body as ts.ObjectLiteralExpression;
    // 只看「回傳物件自身」的 label 屬性（不遞迴 → 擋巢狀 decoy），且須為 PropertyAssignment（擋 getter/shorthand/spread）
    const labelProps = obj.properties.filter(
      (p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'label',
    );
    expect(labelProps.length).toBe(1);
    const lp = labelProps[0];
    expect(ts.isPropertyAssignment(lp)).toBe(true); // 拒 GetAccessorDeclaration 等繞道
    const lv = (lp as ts.PropertyAssignment).initializer;
    // label 必為樣板字串、其中無任何 CallExpression（擋 t()/i18n.t()/defaultValue/helper/別名）、且引用 roster 欄位
    expect(ts.isTemplateExpression(lv) || ts.isNoSubstitutionTemplateLiteral(lv)).toBe(true);
    let hasCall = false;
    const scanCalls = (n: ts.Node) => {
      if (ts.isCallExpression(n)) hasCall = true;
      ts.forEachChild(n, scanCalls);
    };
    scanCalls(lv);
    expect(hasCall).toBe(false);
    expect(lv.getText()).toContain('m.alias');
    expect(lv.getText()).toContain('m.roleLabel');
  });
});
