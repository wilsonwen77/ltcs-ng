import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FALL_CODE, FALL_CODE_SYSTEM } from '../src/fall/fall.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * 跌倒率月統計端點（唯讀跨住民聚合）安全與正確性回歸。
 * 鏡像 appointment-stats / dashboard 範式：patient-scope fail-closed 403、租戶隔離 C-01、
 * month 格式硬擋、傷害程度白名單 fail-safe、uniquePatients 只回計數不外洩住民 id。
 */
let seq = 0;
function fall(opts: {
  injury?: string; // valueString（INJURY_LEVELS 或刻意非白名單）
  patient?: string;
  at: string; // effectiveDateTime ISO8601
  tenant?: string;
}): FhirResource {
  const { injury = 'none', patient = 'pat-A1', at, tenant = TENANT_A } = opts;
  return {
    resourceType: 'Observation',
    id: `fall-${++seq}`,
    status: 'final',
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    code: { coding: [{ system: FALL_CODE_SYSTEM, code: FALL_CODE }] },
    subject: { reference: `Patient/${patient}` },
    effectiveDateTime: at,
    valueString: injury,
  } as FhirResource;
}

describe('FallStats（跌倒率月統計）endpoint', () => {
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

  const token = (scope = 'user/Observation.rs') =>
    mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
  const get = (month: string, scope?: string) =>
    request(app.getHttpServer()).get(`/fall-stats/monthly?month=${encodeURIComponent(month)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('allow：user 層回正確聚合（總數/各傷害程度/不重複住民/人均）；他月不計入', async () => {
    await boot(false, [
      fall({ injury: 'none', patient: 'pat-A1', at: '2026-11-03T09:00:00+08:00' }),
      fall({ injury: 'minor', patient: 'pat-A1', at: '2026-11-10T09:00:00+08:00' }),
      fall({ injury: 'major', patient: 'pat-A2', at: '2026-11-15T09:00:00+08:00' }),
      fall({ injury: 'minor', patient: 'pat-A1', at: '2026-10-20T09:00:00+08:00' }), // 他月→不計入
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.month).toBe('2026-11');
    expect(r.body.total).toBe(3);
    expect(r.body.byInjuryLevel).toEqual({ none: 1, minor: 1, major: 1 });
    expect(r.body.uniquePatients).toBe(2);
    expect(r.body.avgPerPatient).toBe(1.5); // 3 / 2
  });

  it('CR-02：月份查詢送兩個 date 參數（AND），不使用逗號 OR', async () => {
    await boot(false, []);
    const search = jest.spyOn(store, 'searchAll');
    expect((await get('2026-11')).status).toBe(200);
    const query = search.mock.calls[0][2] as { date?: unknown };
    expect(query.date).toEqual(['ge2026-11-01T00:00:00+08:00', 'lt2026-12-01T00:00:00+08:00']);
    expect(typeof query.date).not.toBe('string');
  });

  it('deny：patient 層 token → 403（跨住民機構統計不供個人端）', async () => {
    await boot(false, []);
    const patientToken = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1',
      overrides: { scope: 'patient/Observation.rs' },
    });
    const r = await request(app.getHttpServer()).get('/fall-stats/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(r.status).toBe(403);
  });

  it('deny：缺 Observation.r → 403', async () => {
    await boot(false, []);
    expect((await get('2026-11', 'user/Patient.rs')).status).toBe(403);
  });

  it('dependency（租戶隔離，C-01 fail-closed）：leaky 下游回跨租戶跌倒紀錄 → 403 CROSS-TENANT', async () => {
    await boot(true, [
      fall({ injury: 'minor', patient: 'pat-A1', at: '2026-11-03T09:00:00+08:00', tenant: TENANT_A }),
      fall({ injury: 'major', patient: 'pat-B1', at: '2026-11-05T09:00:00+08:00', tenant: TENANT_B }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('硬擋：month 格式非 YYYY-MM → 400', async () => {
    await boot(false, []);
    expect((await get('2026-13')).status).toBe(400);
    expect((await get('2026/11')).status).toBe(400);
    expect((await get('nov')).status).toBe(400);
  });

  it('fail-safe：傷害程度非白名單（如 catastrophic）不納入 total/byInjuryLevel', async () => {
    await boot(false, [
      fall({ injury: 'major', patient: 'pat-A1', at: '2026-11-03T09:00:00+08:00' }),
      fall({ injury: 'catastrophic', patient: 'pat-A1', at: '2026-11-04T09:00:00+08:00' }), // 非白名單→排除
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.byInjuryLevel).toEqual({ none: 0, minor: 0, major: 1 });
  });

  it('uniquePatients 只回計數、不外洩住民 id', async () => {
    await boot(false, [
      fall({ injury: 'minor', patient: 'pat-A1', at: '2026-11-03T09:00:00+08:00' }),
      fall({ injury: 'major', patient: 'pat-A2', at: '2026-11-04T09:00:00+08:00' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.uniquePatients).toBe(2);
    // 回應只含計數型欄位，不得攜帶任何住民 id（避免跨住民端點反成明細外洩面）
    expect(JSON.stringify(r.body)).not.toContain('pat-A');
    expect(JSON.stringify(r.body)).not.toContain('Patient/');
  });
});
