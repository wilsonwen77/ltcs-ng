// 機構評鑑自評：api 解析/服務類型過濾/mock fail-closed；頁面四大項骨架渲染＋服務類型切換＋不洩官方配分數字。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { listSelfEvaluations } from '../api/assessmentSelfEvaluation';
import { SELF_EVALUATION_MOCK } from '../data/assessmentSelfEvaluationMock';
import AssessmentSelfEvaluationPage from '../pages/AssessmentSelfEvaluationPage';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const EXT = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-assessment-self-evaluation';
const QUESTIONNAIRE = 'https://fhir.ltcs-ng.tw/Questionnaire/ltcs-facility-self-evaluation';
function qr(opts: { id: string; serviceType: string; section: string; code: string; status?: string; answer?: string }) {
  return {
    resourceType: 'QuestionnaireResponse', id: opts.id, questionnaire: QUESTIONNAIRE, status: opts.status ?? 'in-progress',
    item: [{ linkId: opts.code, text: `題目 ${opts.code}`, answer: [{ valueString: opts.answer ?? '說明' }] }],
    extension: [{ url: EXT, extension: [{ url: 'serviceType', valueCode: opts.serviceType }, { url: 'section', valueCode: opts.section }] }],
  };
}

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function loadApi(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/assessmentSelfEvaluation');
}

describe('assessment self-evaluation api', () => {
  it('listSelfEvaluations：解析服務類型/大項/題目/狀態；過濾非本問卷', async () => {
    const entries = [
      qr({ id: 's1', serviceType: 'residential', section: 'management', code: 'M-01', status: 'completed' }),
      qr({ id: 's2', serviceType: 'residential', section: 'rights', code: 'R-01' }),
      { resourceType: 'QuestionnaireResponse', id: 'other', questionnaire: 'https://other', status: 'completed', item: [] },
    ];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ total: 3, entries }, 200)));
    const rows = await listSelfEvaluations();
    expect(rows.map((r) => r.id).sort()).toEqual(['s1', 's2']);
    expect(rows.find((r) => r.id === 's1')).toMatchObject({ serviceType: 'residential', section: 'management', status: 'completed' });
  });

  it('listSelfEvaluations：serviceType 過濾且帶入查詢字串', async () => {
    const entries = [
      qr({ id: 's1', serviceType: 'residential', section: 'management', code: 'M-01' }),
      qr({ id: 's2', serviceType: 'home', section: 'management', code: 'M-01' }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listSelfEvaluations('home');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/serviceType=home$/);
    expect(rows.map((r) => r.id)).toEqual(['s2']);
  });

  it('PROD + 後端失敗 → 拋錯（fail-closed，不退 mock）', async () => {
    const api = await loadApi({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(api.listSelfEvaluations()).rejects.toThrow();
  });

  it('反向對照：DEV 後端不可用 → 退示範骨架（lastSource=mock，四大項皆有題）', async () => {
    const api = await loadApi({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const rows = await api.listSelfEvaluations();
    expect(api.lastSource).toBe('mock');
    const sections = new Set(rows.map((r) => r.section));
    expect(sections).toEqual(new Set(['management', 'professional-care', 'safety-environment', 'rights']));
  });

  it('🔴 示範骨架不含官方配分數字（無「配分」「X分」字樣）', () => {
    const serialized = JSON.stringify(SELF_EVALUATION_MOCK);
    expect(serialized).not.toMatch(/配分|\d+\s*分(?![鐘析])/);
  });
});

describe('AssessmentSelfEvaluationPage 渲染', () => {
  it('後端不可用 → 顯示示範資料標記、四大項卡、服務類型切換改變內容', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    render(<MemoryRouter><AssessmentSelfEvaluationPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: '機構評鑑自評表' })).toBeTruthy();
    for (const name of ['經營管理效能', '專業照護品質', '安全環境設備', '個案權益保障']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    await waitFor(() => expect(screen.getByText('示範資料（後端未連線）')).toBeTruthy());
    // 預設住宿式：四大項皆有題
    await waitFor(() => expect(screen.getByText('是否建立住民申訴管道並公告？')).toBeTruthy());
    // 切換到居家式 → 內容改變；專業照護此服務類型空
    fireEvent.click(screen.getByRole('tab', { name: '居家式' }));
    await waitFor(() => expect(screen.getByText('是否訂有服務人員派遣與督導機制？')).toBeTruthy());
    const careCard = screen.getByRole('region', { name: '專業照護品質' });
    expect(within(careCard).getByText('此服務類型此大項尚無自評紀錄。')).toBeTruthy();
  });
});
