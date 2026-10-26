import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode } from '../src/common/authz-error';
import { NO_MONEY_CODE } from '../src/fhir/report-validation';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch9 報表 backend 驗收 (worker-b)：Measure(指標定義)、MeasureReport(品質+營運指標計算結果) CRUD。
 * 共用優先——皆標準 FHIR，CRUD 由既有通用 FhirController(/fhir/:resourceType) 代理
 * (租戶 token→scope→蓋租戶/去敏/patient-scope→出口 enforce)，未另建端點、無新 src。確定性 FakeFhirStore。
 * 綁定：MeasureReport.measure=Measure canonical、subject=Patient/Group(個案/群體)、reporter=Organization/Practitioner。
 * 🔴 紅線：純統計——MeasureReport **無金額欄位**，絕不碰請款/給付/申報(B7 待 Wilson)。
 * 指標碼：Measure.topic/identifier、MeasureReport.measure 綁 Lane-G QualityIndicator/OperationalIndicator 碼
 *   (G 發碼前用 text/canonical 佔位，不自鑄；G 清單到即 text→coded re-bind，比照 Batch3/6)。
 * 去敏繼承：MeasureReport 為彙總計數(無個資);若 reporter=Practitioner → 人員 display 英碼繼承。
 */
async function makeApp(): Promise<{ app: INestApplication; store: FakeFhirStore }> {
  const store = new FakeFhirStore(false, []);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return { app, store };
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const supB = () => mintToken({ tenant: TENANT_B, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const tenantCodes = (b: any): string[] => (b?.meta?.security ?? []).map((s: any) => s.code);
const PSEUDONYM = /^~[a-z0-9]+$/;

describe('Batch9 報表 CRUD (共用 FhirController 代理；純統計無金額)', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeAll(async () => { ({ app, store } = await makeApp()); });
  afterAll(async () => app?.close());

  const create = (tok: string, rt: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(`/fhir/${rt}`).set(bearer(tok)).send({ resourceType: rt, ...body });
  const read = (tok: string, rt: string, id: string) =>
    request(app.getHttpServer()).get(`/fhir/${rt}/${id}`).set(bearer(tok));
  const search = (tok: string, rt: string, qs = '') =>
    request(app.getHttpServer()).get(`/fhir/${rt}${qs}`).set(bearer(tok));
  const put = (tok: string, rt: string, id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).put(`/fhir/${rt}/${id}`).set(bearer(tok)).send({ resourceType: rt, id, ...body });
  const del = (tok: string, rt: string, id: string) =>
    request(app.getHttpServer()).delete(`/fhir/${rt}/${id}`).set(bearer(tok));

  // 指標碼佔位(待 Lane-G QualityIndicator/OperationalIndicator canonical+碼 re-bind)
  const QI_SYS = 'https://fhir.ltcs-ng.tw/CodeSystem/QualityIndicator'; // placeholder canonical
  const MEASURE_ADL = 'Measure/adl-improve-rate'; // canonical ref 佔位

  // ── BB9-1：Measure/MeasureReport 完整 CRUD + 綁指標/機構 + 租戶隔離 ──
  describe('BB9-1 Measure/MeasureReport 完整 CRUD；綁指標；租戶隔離', () => {
    const TYPES = [
      { rt: 'Measure', body: { status: 'active', name: 'ADLImprovementRate', title: 'ADL 改善率', scoring: { coding: [{ text: 'proportion' }] }, topic: [{ text: 'ADL改善率' }], group: [{ population: [{ code: { text: 'numerator' } }, { code: { text: 'denominator' } }] }] }, upd: { key: 'status', val: 'retired' } },
      { rt: 'MeasureReport', body: { status: 'complete', type: 'summary', measure: MEASURE_ADL, date: '2026-10-25', period: { start: '2026-09-01', end: '2026-09-30' }, reporter: { reference: 'Organization/org-A' }, group: [{ measureScore: { value: 0.72 }, population: [{ code: { text: 'numerator' }, count: 36 }, { code: { text: 'denominator' }, count: 50 }] }] }, upd: { key: 'status', val: 'pending' } },
    ];

    it.each(TYPES)('$rt：建→讀→查得到→更新→刪→查無；蓋本租戶；跨租戶 B 讀→403', async ({ rt, body, upd }) => {
      const c = await create(supA(), rt, body);
      expect([200, 201]).toContain(c.status);
      const id = c.body.id as string;
      expect(tenantCodes(c.body)).toContain(TENANT_A);
      expect((await read(supA(), rt, id)).status).toBe(200);
      const s = await search(supA(), rt);
      expect(s.body.resourceType).toBe('Bundle');
      expect((s.body.entry ?? []).map((e: any) => e.resource?.id)).toContain(id);
      const u = await put(supA(), rt, id, { ...body, [upd.key]: upd.val });
      expect([200, 201]).toContain(u.status);
      expect((((await read(supA(), rt, id)).body) as any)[upd.key]).toBe(upd.val);
      const rb = await read(supB(), rt, id);
      expect(rb.status).toBe(403);
      expect(rb.body.code).toBe(AuthzCode.CROSS_TENANT);
      const d = await del(supA(), rt, id);
      expect([200, 204]).toContain(d.status);
      expect((await read(supA(), rt, id)).body?.resourceType).toBe('OperationOutcome');
    });

    it('綁定/統計值保留：MeasureReport.measure=Measure、measureScore/population.count 原樣保留', async () => {
      const mr = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: MEASURE_ADL, period: { start: '2026-09-01', end: '2026-09-30' },
        group: [{ measureScore: { value: 0.72 }, population: [{ code: { text: 'numerator' }, count: 36 }, { code: { text: 'denominator' }, count: 50 }] }],
      });
      expect([200, 201]).toContain(mr.status);
      expect(mr.body.measure).toBe(MEASURE_ADL); // 綁指標
      expect(mr.body.group[0].measureScore.value).toBe(0.72); // 統計值(比率)保留
      expect(mr.body.group[0].population[0].count).toBe(36); // 計數保留
    });

    it('🔴 紅線：MeasureReport 不含任何金額欄位(純統計)', async () => {
      const mr = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: 'Measure/bed-occupancy', period: { start: '2026-09-01', end: '2026-09-30' },
        group: [{ measureScore: { value: 0.88 } }],
      });
      expect([200, 201]).toContain(mr.status);
      const j = JSON.stringify(mr.body).toLowerCase();
      for (const moneyKey of ['money', 'currency', 'amount', 'charge', 'price', 'cost', 'invoice', 'claim', 'payment']) {
        expect(j).not.toContain(`"${moneyKey}"`);
      }
    });

    it('🔴 故意違規(紅線 guard)：MeasureReport 夾帶 Money 型別金額 → 400 MONEY-NOT-ALLOWED；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      // Money 定論信號(精準、不誤殺臨床 Quantity)：valueMoney(*Money 鍵)、Money.currency、ISO4217 system。
      const vectors = [
        { url: 'x', valueMoney: { value: 1200, currency: 'TWD' } }, // *Money 鍵 + currency
        { url: 'x', valueMoney: { value: 1, currency: 'AED' } }, // 清單無關(鍵+currency 定論，不靠貨幣清單)
      ];
      for (const ext of vectors) {
        const r = await create(supA(), 'MeasureReport', { status: 'complete', type: 'summary', measure: 'Measure/x', extension: [ext] });
        expect(r.status).toBe(400);
        expect(String(r.body.message ?? '')).toContain(NO_MONEY_CODE);
      }
      // ISO4217 system 編碼金額亦擋
      const iso = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: 'Measure/x',
        extension: [{ url: 'x', valueCoding: { system: 'urn:iso:std:iso:4217', code: 'TWD' } }],
      });
      expect(iso.status).toBe(400);
      expect(spy).not.toHaveBeenCalled(); // 零落地
      spy.mockRestore();
    });

    it('allow：MeasureReport 合法臨床/比率 Quantity(非 Money 型別) 不誤殺', async () => {
      // 撤回 unit 形狀判定後,臨床單位(含 3 大寫如 MET)與比率不再誤殺;Quantity.unit 偽裝貨幣為殘留(需 ValueSet/validator)。
      const r = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: 'Measure/activity',
        group: [{ measureScore: { value: 3.5, unit: 'MET' }, population: [{ code: { text: 'n' }, count: 10 }] }],
      });
      expect([200, 201]).toContain(r.status);
      expect(r.body.group[0].measureScore.value).toBe(3.5);
    });

    it('🔴 故意違規(Codex m3-final)：Bundle 內嵌 MeasureReport.valueMoney 外殼夾帶 → 400；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), 'Bundle', {
        type: 'collection',
        entry: [{ resource: { resourceType: 'MeasureReport', status: 'complete', type: 'summary', measure: 'Measure/x', extension: [{ url: 'x', valueMoney: { value: 9, currency: 'TWD' } }] } }],
      });
      expect(r.status).toBe(400);
      expect(String(r.body.message ?? '')).toContain(NO_MONEY_CODE);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  // ── BB9-2：fail-closed + 去敏繼承 + allow/deny/dependency ──
  describe('BB9-2 fail-closed + 去敏繼承 + allow/deny/dependency(故意違規被擋)', () => {
    it('🔴 deny：無 token → 403 MISSING-TOKEN', async () => {
      const r = await request(app.getHttpServer()).post('/fhir/MeasureReport').send({ resourceType: 'MeasureReport', status: 'complete', type: 'summary' });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.MISSING_TOKEN);
    });

    it('🔴 deny：scope 不足(唯讀) 建 Measure → 403 INSUFFICIENT-SCOPE', async () => {
      const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
      const r = await create(ro, 'Measure', { status: 'active', name: 'X' });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.INSUFFICIENT_SCOPE);
    });

    it('🔴 deny：寫入夾帶他租戶標籤 → 403 CROSS-TENANT；儲存層零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const r = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: MEASURE_ADL,
        meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] },
      });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_TENANT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('🔴 dependency 負向：patient-scope 個別報表 subject=他病人 → 403 CROSS-PATIENT；零落地', async () => {
      const spy = jest.spyOn(store, 'create');
      spy.mockClear();
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MeasureReport.cruds' } });
      const r = await create(fam, 'MeasureReport', { status: 'complete', type: 'individual', measure: MEASURE_ADL, subject: { reference: 'Patient/pat-OTHER' } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('allow：patient-scope 個別報表 subject=本 launch patient → 放行', async () => {
      const fam = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MeasureReport.cruds' } });
      const r = await create(fam, 'MeasureReport', { status: 'complete', type: 'individual', measure: MEASURE_ADL, subject: { reference: 'Patient/pat-A1' } });
      expect([200, 201]).toContain(r.status);
    });

    it('🔴 de-id 繼承：MeasureReport.reporter(人員)display 英碼；統計值不受影響', async () => {
      const mr = await create(supA(), 'MeasureReport', {
        status: 'complete', type: 'summary', measure: MEASURE_ADL,
        reporter: { reference: 'Practitioner/prac-1', display: 'Alice Smith' },
        group: [{ measureScore: { value: 0.72 } }],
      });
      expect([200, 201]).toContain(mr.status);
      expect(String(mr.body.reporter.display)).not.toContain('Alice Smith');
      expect(String(mr.body.reporter.display)).toMatch(PSEUDONYM); // 人員 display 英碼
      expect(mr.body.group[0].measureScore.value).toBe(0.72); // 統計值保留
    });
  });
});
