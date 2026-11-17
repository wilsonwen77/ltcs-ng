import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { SERVICE_ACTIVITY_SYSTEM, SERVICE_RECORD_PROFILE } from '../src/service-record/service-record.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Procedure.r') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

let seq = 0;
function svc(opts: {
  performedDateTime: string;
  activity?: string;
  patient?: string;
  tenant?: string;
  /** 是否為 service-record（帶 LtcsServiceRecord profile）。false＝非服務紀錄 Procedure。 */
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

describe('ServiceStats（服務量月統計）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  async function boot(leaky: boolean, extra: FhirResource[]): Promise<void> {
    store = new FakeFhirStore(leaky, [...SEED, ...extra]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const get = (month: string, scope?: string) =>
    request(app.getHttpServer()).get(`/service-stats/monthly?month=${encodeURIComponent(month)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('月統計：total/byActivity/distinctPatients；他月不計入', async () => {
    await boot(false, [
      svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-11-05T10:00:00+08:00', activity: 'bathing', patient: 'pat-A2' }),
      svc({ performedDateTime: '2026-11-10T11:00:00+08:00', activity: 'repositioning', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-11-12T08:00:00+08:00', activity: 'feeding', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-11-20T14:00:00+08:00', activity: 'repositioning', patient: 'pat-A2' }),
      // 他月不計入
      svc({ performedDateTime: '2026-10-31T23:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-12-01T00:30:00+08:00', activity: 'feeding', patient: 'pat-A2' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.month).toBe('2026-11');
    expect(r.body.total).toBe(5);
    expect(r.body.byActivity.bathing).toBe(2);
    expect(r.body.byActivity.repositioning).toBe(2);
    expect(r.body.byActivity.feeding).toBe(1);
    expect(r.body.byActivity.toileting).toBe(0); // 白名單皆列，無者為 0
    expect(r.body.distinctPatients).toBe(2);
  });

  it('CR-02：月份查詢送兩個 date 參數（AND），不使用逗號 OR', async () => {
    await boot(false, []);
    const search = jest.spyOn(store, 'searchAll');
    expect((await get('2026-11')).status).toBe(200);
    const query = search.mock.calls[0][2] as { date?: unknown };
    expect(query.date).toEqual(['ge2026-11-01T00:00:00+08:00', 'lt2026-12-01T00:00:00+08:00']);
    expect(typeof query.date).not.toBe('string');
  });

  it('台北月界：UTC 10/31T16:00Z = 台北 11/01T00:00 計入 11 月；前一分鐘不計入', async () => {
    await boot(false, [
      svc({ performedDateTime: '2026-10-31T16:00:00Z', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-10-31T15:59:00Z', activity: 'bathing', patient: 'pat-A1' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
  });

  it('空資料 → 0（total/各活動/distinctPatients）', async () => {
    await boot(false, []);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.distinctPatients).toBe(0);
    expect(r.body.byActivity.bathing).toBe(0);
    expect(r.body.byActivity.feeding).toBe(0);
  });

  it('硬擋：month 格式錯 → 400', async () => {
    await boot(false, []);
    expect((await get('2026-13')).status).toBe(400);
    expect((await get('2026/11')).status).toBe(400);
    expect((await get('nov')).status).toBe(400);
  });

  it('deny：patient 層 → 403；缺 Procedure.r → 403', async () => {
    await boot(false, []);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Procedure.r' } });
    const denied = await request(app.getHttpServer()).get('/service-stats/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
    expect((await get('2026-11', 'user/Patient.r')).status).toBe(403);
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 跨租戶 Procedure → 403 CROSS-TENANT', async () => {
    await boot(true, [
      svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1', tenant: TENANT_A }),
      svc({ performedDateTime: '2026-11-05T09:00:00+08:00', activity: 'feeding', patient: 'pat-B1', tenant: TENANT_B }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('非服務紀錄 Procedure（無 LtcsServiceRecord profile）不計入', async () => {
    await boot(false, [
      svc({ performedDateTime: '2026-11-03T09:00:00+08:00', activity: 'bathing', patient: 'pat-A1' }),
      svc({ performedDateTime: '2026-11-04T09:00:00+08:00', activity: 'bathing', patient: 'pat-A2', serviceRecord: false }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.byActivity.bathing).toBe(1);
    expect(r.body.distinctPatients).toBe(1);
  });
});
