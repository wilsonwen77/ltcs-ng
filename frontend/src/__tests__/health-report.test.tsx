// 健康報告趨勢模組測試：toSeries 分組/排序/在範圍判定；TrendChart/ComparisonTable 渲染；
// HealthReportPage opaque 去敏守衛、mock 渲染、i18n fallback、去敏（無真名）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toSeries, fetchHealthReport, type DiagnosticObservation, type TrendSeries } from '../api/healthReport';
import { HEALTH_REPORT_MOCK } from '../data/healthReportMock';
import TrendChart from '../components/health/TrendChart';
import ComparisonTable from '../components/health/ComparisonTable';
import HealthReportPage from '../pages/HealthReportPage';
import i18n from '../i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const series = toSeries(HEALTH_REPORT_MOCK);
const glucose = () => series.find((s) => s.code === '1558-6') as TrendSeries;
const weight = () => series.find((s) => s.code === '29463-7') as TrendSeries;

describe('toSeries 分組/排序/在範圍', () => {
  it('依 code 分組為 3 檢項、display 升冪', () => {
    expect(series.length).toBe(3);
    expect(series.map((s) => s.code).sort()).toEqual(['1558-6', '29463-7', '8480-6']);
  });
  it('points 以 effective 升冪、參考範圍正確', () => {
    const g = glucose();
    expect(g.unit).toBe('mg/dL');
    expect(g.low).toBe(70);
    expect(g.high).toBe(99);
    expect(g.points.map((p) => p.effective)).toEqual(['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01']);
  });
  it('inRange 判定：超上界→false、範圍內→true', () => {
    const g = glucose();
    // 96,105,118,101,94 vs 70–99
    expect(g.points.map((p) => p.inRange)).toEqual([true, false, false, false, true]);
  });
  it('無參考範圍 → inRange 為 null（不誤判）', () => {
    const w = weight();
    expect(w.low).toBeNull();
    expect(w.high).toBeNull();
    expect(w.points.every((p) => p.inRange === null)).toBe(true);
  });
});

describe('TrendChart 渲染', () => {
  it('svg role=img + aria-label 含檢項與單位；參考範圍帶存在；超範圍點標色；資料表列數相符', () => {
    const { container } = render(<TrendChart series={glucose()} />);
    const svg = screen.getByRole('img');
    expect(svg.getAttribute('aria-label')).toContain('空腹血糖');
    expect(svg.getAttribute('aria-label')).toContain('mg/dL');
    expect(container.querySelector('.trend-band')).toBeTruthy(); // 有參考範圍 → 有帶
    expect(container.querySelectorAll('.trend-dot').length).toBe(5);
    expect(container.querySelectorAll('.trend-dot.out').length).toBe(3); // 105/118/101 超範圍
    // 視覺隱藏資料表：5 期資料列
    expect(container.querySelectorAll('tbody tr').length).toBe(5);
  });
  it('無參考範圍檢項 → 不畫範圍帶', () => {
    const { container } = render(<TrendChart series={weight()} />);
    expect(container.querySelector('.trend-band')).toBeNull();
  });
});

describe('ComparisonTable 渲染', () => {
  it('各檢項基期/最新/變化/旗標；血糖 96→94 下降、最新在範圍', () => {
    render(<ComparisonTable series={series} />);
    const row = screen.getByRole('row', { name: /空腹血糖/ });
    const cells = within(row).getAllByRole('cell');
    // cells: 基期 / 最新 / 變化 / 參考範圍 / 判讀
    expect(cells[0].textContent).toContain('96 mg/dL');
    expect(cells[1].textContent).toContain('94 mg/dL');
    expect(cells[2].textContent).toContain('-2'); // 下降 2
    expect(cells[4].textContent).toContain('範圍內'); // 最新 94 在 70–99
  });
});

function renderPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cases/:id/health" element={<HealthReportPage />} />
        <Route path="/cases/:id" element={<div data-testid="detail">detail</div>} />
        <Route path="/cases" element={<div data-testid="list">list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('HealthReportPage 去敏守衛 / 渲染 / i18n', () => {
  it('非 opaque id（真名）→ replace 導回清單、不渲染圖表', () => {
    renderPage('/cases/王大明/health');
    expect(screen.getByTestId('list')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '健康報告趨勢' })).toBeNull();
  });

  it('opaque id → 載入 mock → 標題＋比對表＋各檢項趨勢圖；畫面無真名', async () => {
    await act(async () => {
      renderPage('/cases/pat-1/health');
      await Promise.resolve();
    });
    expect(await screen.findByRole('heading', { name: '健康報告趨勢' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: '跨期比對' })).toBeTruthy();
    // 三檢項 → 三張趨勢圖（role img）
    expect((await screen.findAllByRole('img')).length).toBe(3);
    // 去敏：mock 無真名；畫面不含任何中文姓名樣式（此處確認無「王大明」等）
    expect(screen.queryByText(/王大明|林志明/)).toBeNull();
  });

  it('切 en（空殼）→ chrome 回退中文、innerHTML 無 raw healthReport. key', async () => {
    await act(async () => {
      renderPage('/cases/pat-1/health');
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: '健康報告趨勢' });
    try {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
      expect(screen.getByRole('heading', { name: '健康報告趨勢' })).toBeTruthy(); // fallback
      expect(screen.getByRole('heading', { name: '跨期比對' })).toBeTruthy();
      expect(document.body.innerHTML).not.toMatch(/healthReport\.[a-zA-Z]/);
      expect(document.body.innerHTML).not.toMatch(/\{\{/);
    } finally {
      await act(async () => {
        await i18n.changeLanguage('zh-Hant');
      });
    }
  });
});

describe('🔴 去敏/URL：fetchHealthReport 非 opaque id 一律拒（fail-closed）', () => {
  it.each(['王大明', 'a/b', 'a?x', '..', 'Alice Wang'])('非 opaque「%s」→ 拋錯、且完全不發查詢', async (id) => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(fetchHealthReport(id)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled(); // 🔴 零查詢：非 opaque id 不得進任何網路請求
  });
});

describe('M4 混合單位：同 LOINC 不同 UCUM 單位不合併（防跨單位誤比）', () => {
  it('同 code 兩單位 → 兩序列，各自單位/範圍', () => {
    const obs: DiagnosticObservation[] = [
      { code: { code: 'X', display: '血糖' }, effective: '2026-01-01', valueQuantity: { value: 90, unit: 'mg/dL' }, referenceRange: { low: { value: 70, unit: 'mg/dL' }, high: { value: 99, unit: 'mg/dL' } } },
      { code: { code: 'X', display: '血糖' }, effective: '2026-02-01', valueQuantity: { value: 5, unit: 'mmol/L' }, referenceRange: { low: { value: 3.9, unit: 'mmol/L' }, high: { value: 5.5, unit: 'mmol/L' } } },
    ];
    const s = toSeries(obs);
    expect(s.length).toBe(2);
    const mg = s.find((x) => x.unit === 'mg/dL')!;
    const mmol = s.find((x) => x.unit === 'mmol/L')!;
    expect(mg.high).toBe(99);
    expect(mmol.high).toBe(5.5);
    expect(mmol.points[0].inRange).toBe(true); // 5 mmol/L 不被拿去和 70–99 比
  });

  it('🔴 歷史點以「自身」參考範圍判定（不套最新範圍）', () => {
    const obs: DiagnosticObservation[] = [
      // 早期範圍寬(0–200)、值150→in；晚期範圍窄(70–99)、值150→out
      { code: { code: 'G', display: '血糖' }, effective: '2026-01-01', valueQuantity: { value: 150, unit: 'mg/dL' }, referenceRange: { low: { value: 0, unit: 'mg/dL' }, high: { value: 200, unit: 'mg/dL' } } },
      { code: { code: 'G', display: '血糖' }, effective: '2026-02-01', valueQuantity: { value: 150, unit: 'mg/dL' }, referenceRange: { low: { value: 70, unit: 'mg/dL' }, high: { value: 99, unit: 'mg/dL' } } },
    ];
    const s = toSeries(obs)[0];
    // 若「最新範圍套全部」(bug)，早期點會變 false → 此斷言擊殺該 bug
    expect(s.points[0].inRange).toBe(true);
    expect(s.points[1].inRange).toBe(false);
  });
});

describe('M3 FHIR 時間：effective 四型讀取＋真時間升冪（經 fetch live 路徑）', () => {
  it('effectiveInstant/Period.start 被讀取；亂序輸入→時間升冪', async () => {
    const bundle = {
      resourceType: 'Bundle',
      entry: [
        { resource: { resourceType: 'Observation', status: 'final', code: { coding: [{ code: 'T', display: '體溫' }] }, effectiveInstant: '2026-03-01T08:00:00Z', valueQuantity: { value: 37.0, unit: 'Cel' } } },
        { resource: { resourceType: 'Observation', status: 'final', code: { coding: [{ code: 'T', display: '體溫' }] }, effectivePeriod: { start: '2026-01-01T08:00:00Z' }, valueQuantity: { value: 36.5, unit: 'Cel' } } },
        { resource: { resourceType: 'Observation', status: 'final', code: { coding: [{ code: 'T', display: '體溫' }] }, effectiveDateTime: '2026-02-01', valueQuantity: { value: 36.8, unit: 'Cel' } } },
        { resource: { resourceType: 'Observation', status: 'final', code: { coding: [{ code: 'T', display: '體溫' }] }, effectiveTiming: { event: ['2026-04-01T08:00:00Z'] }, valueQuantity: { value: 37.2, unit: 'Cel' } } },
      ],
    };
    const spy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => bundle });
    vi.stubGlobal('fetch', spy);
    const s = await fetchHealthReport('pat-1');
    // 整合 task2：驗 live 請求形狀（encoded subject + category=diagnostic + _sort + credentials/Accept）
    const [url, opts] = spy.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(String(url)).toContain('/fhir/Observation?subject=Patient/pat-1');
    expect(String(url)).toContain('category=diagnostic');
    expect(String(url)).toContain('_sort=date');
    expect(opts.credentials).toBe('include');
    expect(String(opts.headers.Accept)).toContain('fhir+json');
    expect(s.length).toBe(1);
    // 四型 effective（dateTime/instant/Period.start/Timing.event[0]）皆被讀取、時間升冪
    expect(s[0].points.map((p) => p.value)).toEqual([36.5, 36.8, 37.0, 37.2]);
  });
});

describe('M5 fail-closed：NO_FALLBACK=true 時後端失敗必拋、不退 mock', () => {
  it('PROD 模式（config NO_FALLBACK=true）→ fetch 失敗拋錯、不回 mock', async () => {
    vi.resetModules();
    vi.doMock('../config', () => ({ API_BASE: '/api', FORCE_MOCK: false, NO_FALLBACK: true, DISPLAY_MASK_NAMES: true, MOCK_MODE: 'false' }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    try {
      const mod = await import('../api/healthReport');
      await expect(mod.fetchHealthReport('pat-1')).rejects.toThrow();
    } finally {
      vi.doUnmock('../config');
      vi.resetModules();
    }
  });
});

describe('M2 單邊參考範圍：範圍帶夾在繪圖區內（不畫出圖外）', () => {
  function bandRect(container: HTMLElement) {
    const r = container.querySelector('.trend-band') as SVGRectElement | null;
    if (!r) return null;
    return { y: Number(r.getAttribute('y')), h: Number(r.getAttribute('height')) };
  }
  // plotH = H(240) - top(16) - bottom(32) = 192；band 須「可見(h>0)」且「不虛胖(<plotH)」
  // ——若 y 值域未納入單邊界(舊 bug)，band 會被夾成 h=0，故此處嚴格 >0 以擊殺退化。
  const PLOT_H = 240 - 16 - 32;
  it('只有 low 且值低於 low → band 可見(0<h<plotH) 且夾在圖內', () => {
    const s: TrendSeries = { key: 'L|u', code: 'L', display: 'x', unit: 'u', low: 100, high: null, points: [{ effective: '2026-01-01', value: 40, inRange: false }, { effective: '2026-02-01', value: 50, inRange: false }] };
    const { container } = render(<TrendChart series={s} />);
    const b = bandRect(container)!;
    expect(b.y).toBeGreaterThanOrEqual(16);
    expect(b.y + b.h).toBeLessThanOrEqual(240 - 32 + 0.001);
    expect(b.h).toBeGreaterThan(0);
    expect(b.h).toBeLessThan(PLOT_H);
  });
  it('只有 high 且值高於 high → band 可見(0<h<plotH) 且夾在圖內', () => {
    const s: TrendSeries = { key: 'H|u', code: 'H', display: 'x', unit: 'u', low: null, high: 10, points: [{ effective: '2026-01-01', value: 80, inRange: false }, { effective: '2026-02-01', value: 90, inRange: false }] };
    const { container } = render(<TrendChart series={s} />);
    const b = bandRect(container)!;
    expect(b.y).toBeGreaterThanOrEqual(16);
    expect(b.y + b.h).toBeLessThanOrEqual(240 - 32 + 0.001);
    expect(b.h).toBeGreaterThan(0);
    expect(b.h).toBeLessThan(PLOT_H);
  });
});

describe('🔴 去敏：臨床 display/unit 不得作為 t() 的 key（AST 守衛）', () => {
  // 允許 t('key',{name:series.display}) 插值；禁 t(series.display) 臨床值當 key。
  it.each(['src/components/health/TrendChart.tsx', 'src/components/health/ComparisonTable.tsx'])(
    '%s：每個 t() 第一參數皆為字串/樣板 key',
    (rel) => {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
      const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const bad: string[] = [];
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't') {
          const a0 = n.arguments[0];
          // 僅允許靜態字串 key；禁 TemplateExpression（t(`${series.display}`) 將臨床值當 key 繞過）。
          const ok = a0 && (ts.isStringLiteral(a0) || ts.isNoSubstitutionTemplateLiteral(a0));
          if (!ok) bad.push(a0 ? a0.getText() : '<none>');
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
      expect(bad).toEqual([]);
    },
  );
});
