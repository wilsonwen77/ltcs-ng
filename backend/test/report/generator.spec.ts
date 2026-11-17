import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { ReportModule } from '../../src/report/report.module';
import { FHIR_CLIENT } from '../../src/fhir/fhir-client.service';
import { FhirResource } from '../../src/tenant/tenant-authz.service';
import { SERVICE_ACTIVITY_SYSTEM, SERVICE_RECORD_PROFILE } from '../../src/service-record/service-record.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from '../fixtures';

/**
 * 子包 A6：報表產生器（唯讀）真測試（/report/monthly 聚合端點），對應 backend/src/report/** 模組。
 * 置於 test/report/ 子目錄（檔名 generator.spec.ts）：避免與既有 test/b9-report.spec.ts
 * （Batch9 Measure/MeasureReport CRUD、不同主題）在同目錄撞 R-CHECK-EXISTING；路徑仍含 report，`jest report` 可匹配。
 *
 * 鏡像 service-stats.spec 範式（FakeStore + mintToken）。ReportModule 尚未接 app.module（控制 session 最後接），
 * 故併 import [AppModule, ReportModule]——AuthModule/TenantModule/FhirModule 皆 @Global，guard/租戶/FHIR client 可解析。
 */
const token = (scope = 'user/Procedure.r') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

let seq = 0;
function svc(opts: {
  performedDateTime: string;
  activity?: string;
  patient?: string;
  tenant?: string;
  serviceRecord?: boolean;
  status?: string;
}): FhirResource {
  const {
    performedDateTime,
    activity = 'bathing',
    patient = 'pat-A1',
    tenant = TENANT_A,
    serviceRecord = true,
    status = 'completed',
  } = opts;
  return {
    resourceType: 'Procedure',
    id: `proc-${++seq}`,
    meta: {
      security: [{ system: TENANT_SYSTEM, code: tenant }],
      versionId: '1',
      ...(serviceRecord ? { profile: [SERVICE_RECORD_PROFILE] } : {}),
    },
    status,
    subject: { reference: `Patient/${patient}` },
    code: { coding: [{ system: SERVICE_ACTIVITY_SYSTEM, code: activity }] },
    performedDateTime,
  } as FhirResource;
}

describe('ReportGenerator（報表產生器，唯讀）/report/monthly', () => {
  let app: INestApplication;

  async function boot(leaky: boolean, extra: FhirResource[]): Promise<void> {
    const store = new FakeFhirStore(leaky, [...SEED, ...extra]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, ReportModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const url = (qs: string) => `/report/monthly?${qs}`;
  const get = (qs: string, scope?: string) =>
    request(app.getHttpServer()).get(url(qs)).set({ Authorization: `Bearer ${token(scope)}` });

  const novThree = () => [
    svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
    svc({ performedDateTime: '2026-11-05T10:00:00+08:00', activity: 'bathing', patient: 'pat-A2' }),
    svc({ performedDateTime: '2026-11-10T11:00:00+08:00', activity: 'repositioning', patient: 'pat-A1' }),
    svc({ performedDateTime: '2026-11-12T08:00:00+08:00', activity: 'feeding', patient: 'pat-A1' }),
    svc({ performedDateTime: '2026-11-20T14:00:00+08:00', activity: 'repositioning', patient: 'pat-A2' }),
    // 他月不計入（dependency：月份邊界）
    svc({ performedDateTime: '2026-10-31T23:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
    svc({ performedDateTime: '2026-12-01T00:30:00+08:00', activity: 'feeding', patient: 'pat-A2' }),
  ];

  // ---- allow ----
  it('allow：預設全欄位月報表（total/byActivity/distinctPatients/sources）；他月不計入', async () => {
    await boot(false, novThree());
    const r = await get('month=2026-11');
    expect(r.status).toBe(200);
    expect(r.body.month).toBe('2026-11');
    expect(r.body.fields).toEqual(['total', 'byActivity', 'distinctPatients', 'sources']);
    expect(r.body.total).toBe(5);
    expect(r.body.byActivity.bathing).toBe(2);
    expect(r.body.byActivity.repositioning).toBe(2);
    expect(r.body.byActivity.feeding).toBe(1);
    expect(r.body.byActivity.toileting).toBe(0); // 白名單皆列
    expect(r.body.distinctPatients).toBe(2);
  });

  it('allow：可選欄位——fields=total 只回 total，不含 byActivity/distinctPatients/sources', async () => {
    await boot(false, novThree());
    const r = await get('month=2026-11&fields=total');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(5);
    expect(r.body.fields).toEqual(['total']);
    expect(r.body.byActivity).toBeUndefined();
    expect(r.body.distinctPatients).toBeUndefined();
    expect(r.body.sources).toBeUndefined();
  });

  it('allow：來源可追溯——sources 每桶為來源 Procedure id，加總＝total、與 byActivity 一致', async () => {
    await boot(false, novThree());
    const r = await get('month=2026-11&fields=byActivity,sources');
    expect(r.status).toBe(200);
    const sources = r.body.sources as Record<string, string[]>;
    expect(sources.bathing).toHaveLength(2);
    expect(sources.repositioning).toHaveLength(2);
    expect(sources.feeding).toHaveLength(1);
    // 每個 id 皆為來源 Procedure（非 Patient），即可回溯到來源 FHIR resource
    for (const ids of Object.values(sources)) {
      for (const id of ids) expect(id.startsWith('proc-')).toBe(true);
    }
    const srcTotal = Object.values(sources).reduce((n, a) => n + a.length, 0);
    const activityTotal = Object.values(r.body.byActivity as Record<string, number>).reduce((n, v) => n + v, 0);
    expect(srcTotal).toBe(activityTotal); // 每個數字可回溯到來源
  });

  it('allow：匯出 CSV（format=csv）→ text/csv，含 field,key,value 列', async () => {
    await boot(false, novThree());
    const r = await get('month=2026-11&format=csv');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.text).toContain('field,key,value');
    expect(r.text).toContain('total,,5');
    expect(r.text).toContain('byActivity,bathing,2');
    expect(r.text).toContain('distinctPatients,,2');
  });

  it('allow：空資料 → total/distinctPatients 0、活動皆 0', async () => {
    await boot(false, []);
    const r = await get('month=2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.distinctPatients).toBe(0);
    expect(r.body.byActivity.bathing).toBe(0);
  });

  // ---- dependency ----
  it('dependency：台北月界——UTC 10/31T16:00Z=台北 11/01 計入；前一分鐘不計入', async () => {
    await boot(false, [
      svc({ performedDateTime: '2026-10-31T16:00:00Z', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-10-31T15:59:00Z', activity: 'bathing', patient: 'pat-A1' }),
    ]);
    const r = await get('month=2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
  });

  it('dependency：非服務紀錄 Procedure（無 LtcsServiceRecord profile）不計入、不入 sources', async () => {
    await boot(false, [
      svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-11-04T09:00:00+08:00', activity: 'bathing', patient: 'pat-A2', serviceRecord: false }),
    ]);
    const r = await get('month=2026-11&fields=total,byActivity,sources');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.byActivity.bathing).toBe(1);
    expect(r.body.sources.bathing).toHaveLength(1);
  });

  // ---- deny ----
  it('deny：缺 scope（user/Patient.r，無 Procedure.r）→ 403', async () => {
    await boot(false, []);
    expect((await get('month=2026-11', 'user/Patient.r')).status).toBe(403);
  });

  it('deny：patient 層 → 403（不得跨住民聚合）', async () => {
    await boot(false, []);
    const patientToken = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Procedure.r' },
    });
    const denied = await request(app.getHttpServer()).get('/report/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
  });

  it('deny：month 非 YYYY-MM → 400', async () => {
    await boot(false, []);
    expect((await get('month=2026-13')).status).toBe(400);
    expect((await get('month=2026/11')).status).toBe(400);
    expect((await get('month=nov')).status).toBe(400);
  });

  it('deny：fields 含非白名單欄位 → 400；format 非 json|csv → 400', async () => {
    await boot(false, []);
    expect((await get('month=2026-11&fields=total,amount')).status).toBe(400); // amount 非白名單（亦守金流紅線）
    expect((await get('month=2026-11&fields=bogus')).status).toBe(400); // 未知欄位 → 400
    expect((await get('month=2026-11&format=pdf')).status).toBe(400);
  });

  it('deny（租戶隔離 C-01 fail-closed）：leaky 跨租戶 Procedure → 403 CROSS-TENANT（整包拒）', async () => {
    await boot(true, [
      svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1', tenant: TENANT_A }),
      svc({ performedDateTime: '2026-11-05T09:00:00+08:00', activity: 'feeding', patient: 'pat-B1', tenant: TENANT_B }),
    ]);
    const r = await get('month=2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('deny：患者 id 不外洩——回應不含任何 Patient/ 參照或住民 id（只回計數）', async () => {
    await boot(false, novThree());
    const r = await get('month=2026-11'); // 全欄位（含 sources）
    expect(r.status).toBe(200);
    const body = JSON.stringify(r.body);
    expect(body).not.toContain('Patient/');
    expect(body).not.toContain('pat-A1');
    expect(body).not.toContain('pat-A2');
    expect(r.body.distinctPatients).toBe(2); // 住民以計數呈現
  });

  // ---- 退修第 1 輪：M1 date 陣列（AND）/ M2 malformed Bundle 503 / Minor 無 id fail-closed ----
  it('M1：date 以陣列（AND 區間）傳下游，非逗號-OR 單字串', async () => {
    const store = new FakeFhirStore(false, [...SEED]);
    const spy = jest.spyOn(store, 'searchAll');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, ReportModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const r = await request(app.getHttpServer()).get('/report/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${token()}` });
    expect(r.status).toBe(200);
    expect(spy).toHaveBeenCalled();
    const query = spy.mock.calls[0][2] as Record<string, unknown>;
    expect(Array.isArray(query.date)).toBe(true);
    expect(query.date).toEqual(['ge2026-11-01T00:00:00+08:00', 'lt2026-12-01T00:00:00+08:00']);
  });

  async function bootStub(searchAllResult: unknown): Promise<void> {
    const stub = { searchAll: async () => searchAllResult };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, ReportModule] })
      .overrideProvider(FHIR_CLIENT).useValue(stub)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }

  it('M2：下游回 type:history（非 searchset）→ 503（不得偽裝空報表）', async () => {
    await bootStub({ resourceType: 'Bundle', type: 'history', entry: [] });
    expect((await get('month=2026-11')).status).toBe(503);
  });

  it('M2：下游 Bundle.entry 非陣列 → 503', async () => {
    await bootStub({ resourceType: 'Bundle', type: 'searchset', entry: 'nope' });
    expect((await get('month=2026-11')).status).toBe(503);
  });

  it('M2：合法空 Bundle（entry 缺/空）→ 200 total 0（非 503）', async () => {
    await bootStub({ resourceType: 'Bundle', type: 'searchset' });
    const r = await get('month=2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
  });

  it('Minor：缺 id 的服務紀錄 → fail-closed 不計入（total == Σsources）', async () => {
    const noId = svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1' });
    delete (noId as { id?: unknown }).id;
    await boot(false, [
      noId,
      svc({ performedDateTime: '2026-11-04T09:00:00+08:00', activity: 'feeding', patient: 'pat-A1' }),
    ]);
    const r = await get('month=2026-11&fields=total,byActivity,sources');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1); // 無 id 的 bathing 不計入
    expect(r.body.byActivity.bathing).toBe(0);
    expect(r.body.byActivity.feeding).toBe(1);
    const srcTotal = Object.values(r.body.sources as Record<string, string[]>).reduce((n, a) => n + a.length, 0);
    expect(srcTotal).toBe(r.body.total); // total == Σsources（追溯一致）
  });

  // ---- 唯讀：無寫入路由 ----
  it('唯讀：POST/PUT/PATCH/DELETE /report/monthly 皆無路由（非 2xx）', async () => {
    await boot(false, []);
    const srv = app.getHttpServer();
    const auth = { Authorization: `Bearer ${token()}` };
    for (const res of [
      await request(srv).post('/report/monthly?month=2026-11').set(auth),
      await request(srv).put('/report/monthly?month=2026-11').set(auth),
      await request(srv).patch('/report/monthly?month=2026-11').set(auth),
      await request(srv).delete('/report/monthly?month=2026-11').set(auth),
    ]) {
      expect(res.status).toBeGreaterThanOrEqual(400); // 無寫入路由 → 404（NestJS 未匹配）
    }
  });
});
