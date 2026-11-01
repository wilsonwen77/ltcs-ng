// 本 spec 不用藥品主檔：指向不存在路徑讓 MedicationMasterService 跳過載入 54MB（否則每次 boot AppModule
// 都載一次、12 測 × 54MB → OOM）。medication master 缺檔為 graceful skip（isReady=false、不拋）。
process.env.DRUG_MASTER_PATH = 'D:/life/ltcs-ng/backend/test/__no_master_for_stats_spec__.ndjson';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FALL_CODE, FALL_CODE_SYSTEM } from '../src/fall/fall.contract';
import { WOUND_CODE, WOUND_CODE_SYSTEM } from '../src/wound/wound.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * Batch9 評鑑率指標（唯讀統計聚合）：fall-stats / wound-stats monthly。
 * 鏡像 appointment-stats：user/system only、patient 403、台北曆月複驗、leaky 跨租戶 CROSS-TENANT、純計數無金額。
 */
let seq = 0;
function obs(opts: {
  system: string; code: string; value: string; eff: string;
  patient?: string; tenant?: string; status?: string;
}): FhirResource {
  const { system, code, value, eff, patient = 'pat-A1', tenant = TENANT_A, status = 'final' } = opts;
  return {
    resourceType: 'Observation',
    id: `obs-${++seq}`,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    status,
    code: { coding: [{ system, code }] },
    subject: { reference: `Patient/${patient}` },
    effectiveDateTime: eff,
    valueString: value,
  } as FhirResource;
}
const fall = (o: Partial<Parameters<typeof obs>[0]> & { eff: string }) =>
  obs({ system: FALL_CODE_SYSTEM, code: FALL_CODE, value: 'minor', ...o });
const wound = (o: Partial<Parameters<typeof obs>[0]> & { eff: string }) =>
  obs({ system: WOUND_CODE_SYSTEM, code: WOUND_CODE, value: 'stage-2', ...o });

const token = (scope = 'user/Observation.r') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

async function boot(leaky: boolean, extra: FhirResource[]): Promise<INestApplication> {
  const store = new FakeFhirStore(leaky, [...SEED, ...extra]);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store)
    .compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('fall-stats（跌倒率月統計）', () => {
  let app: INestApplication;
  afterEach(async () => app?.close());
  const get = (month: string, scope?: string) =>
    request(app.getHttpServer()).get(`/fall-stats/monthly?month=${encodeURIComponent(month)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('🔴 月統計：total/依傷害程度/distinct 住民/每住民平均；他月不計入', async () => {
    app = await boot(false, [
      fall({ eff: '2026-11-03T09:00:00+08:00', value: 'major', patient: 'pat-A1' }),
      fall({ eff: '2026-11-05T09:00:00+08:00', value: 'minor', patient: 'pat-A1' }),
      fall({ eff: '2026-11-10T09:00:00+08:00', value: 'none', patient: 'pat-A2' }),
      fall({ eff: '2026-10-31T23:00:00+08:00', value: 'minor', patient: 'pat-A1' }), // 他月
      fall({ eff: '2026-12-01T00:30:00+08:00', value: 'minor', patient: 'pat-A1' }), // 他月
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.month).toBe('2026-11');
    expect(r.body.total).toBe(3);
    expect(r.body.byInjuryLevel).toEqual({ none: 1, minor: 1, major: 1 });
    expect(r.body.uniquePatients).toBe(2);
    expect(r.body.avgPerPatient).toBe(1.5);
  });

  it('台北月界：UTC 10/31T16:00Z=台北 11/01 計入；前一分鐘不計入', async () => {
    app = await boot(false, [
      fall({ eff: '2026-10-31T16:00:00Z' }),
      fall({ eff: '2026-10-31T15:59:00Z' }),
    ]);
    expect((await get('2026-11')).body.total).toBe(1);
  });

  it('空資料 → total 0、分布全 0、avgPerPatient null', async () => {
    app = await boot(false, []);
    const r = await get('2026-11');
    expect(r.body.total).toBe(0);
    expect(r.body.byInjuryLevel).toEqual({ none: 0, minor: 0, major: 0 });
    expect(r.body.uniquePatients).toBe(0);
    expect(r.body.avgPerPatient).toBeNull();
  });

  it('fail-safe：非法傷害程度不得進入統計或住民分母', async () => {
    app = await boot(false, [
      fall({ eff: '2026-11-03T09:00:00+08:00', value: 'not-a-level' }),
      fall({ eff: '2026-11-04T09:00:00+08:00', value: 'minor' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.byInjuryLevel).toEqual({ none: 0, minor: 1, major: 0 });
    expect(r.body.uniquePatients).toBe(1);
  });

  it('🔴 硬擋：month 格式錯 → 400', async () => {
    app = await boot(false, []);
    expect((await get('2026-13')).status).toBe(400);
    expect((await get('2026/11')).status).toBe(400);
    expect((await get('nov')).status).toBe(400);
  });

  it('🔴 deny：patient 層 → 403；缺 Observation.r → 403', async () => {
    app = await boot(false, []);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    const denied = await request(app.getHttpServer()).get('/fall-stats/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(denied.status).toBe(403);
    expect((await get('2026-11', 'user/Patient.r')).status).toBe(403);
  });

  it('🔴 dependency（C-01 fail-closed）：leaky 跨租戶 → 403 CROSS-TENANT', async () => {
    app = await boot(true, [
      fall({ eff: '2026-11-03T09:00:00+08:00', patient: 'pat-A1', tenant: TENANT_A }),
      fall({ eff: '2026-11-05T09:00:00+08:00', patient: 'pat-B1', tenant: TENANT_B }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });
});

describe('wound-stats（壓瘡發生率月統計）', () => {
  let app: INestApplication;
  afterEach(async () => app?.close());
  const get = (month: string, scope?: string) =>
    request(app.getHttpServer()).get(`/wound-stats/monthly?month=${encodeURIComponent(month)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('🔴 月統計：total/依 NPUAP 分期/distinct 住民/每住民平均；他月不計入', async () => {
    app = await boot(false, [
      wound({ eff: '2026-11-03T09:00:00+08:00', value: 'stage-1', patient: 'pat-A1' }),
      wound({ eff: '2026-11-05T09:00:00+08:00', value: 'stage-2', patient: 'pat-A1' }),
      wound({ eff: '2026-11-10T09:00:00+08:00', value: 'stage-2', patient: 'pat-A2' }),
      wound({ eff: '2026-12-02T09:00:00+08:00', value: 'stage-3', patient: 'pat-A1' }), // 他月
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(3);
    expect(r.body.byStage['stage-1']).toBe(1);
    expect(r.body.byStage['stage-2']).toBe(2);
    expect(r.body.byStage['stage-3']).toBe(0);
    expect(r.body.byStage.healed).toBe(0);
    expect(r.body.uniquePatients).toBe(2);
    expect(r.body.avgPerPatient).toBe(1.5);
  });

  it('空資料 → total 0、avgPerPatient null', async () => {
    app = await boot(false, []);
    const r = await get('2026-11');
    expect(r.body.total).toBe(0);
    expect(r.body.uniquePatients).toBe(0);
    expect(r.body.avgPerPatient).toBeNull();
  });

  it('fail-safe：非法壓瘡分期不得進入統計或住民分母', async () => {
    app = await boot(false, [
      wound({ eff: '2026-11-03T09:00:00+08:00', value: 'not-a-stage' }),
      wound({ eff: '2026-11-04T09:00:00+08:00', value: 'stage-2' }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.byStage['stage-2']).toBe(1);
    expect(r.body.uniquePatients).toBe(1);
  });

  it('🔴 硬擋：month 格式錯 → 400', async () => {
    app = await boot(false, []);
    expect((await get('2026-13')).status).toBe(400);
  });

  it('🔴 deny：patient 層 → 403；缺 Observation.r → 403', async () => {
    app = await boot(false, []);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/wound-stats/monthly?month=2026-11')
      .set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
    expect((await get('2026-11', 'user/Patient.r')).status).toBe(403);
  });

  it('🔴 dependency（C-01 fail-closed）：leaky 跨租戶 → 403 CROSS-TENANT', async () => {
    app = await boot(true, [
      wound({ eff: '2026-11-03T09:00:00+08:00', patient: 'pat-A1', tenant: TENANT_A }),
      wound({ eff: '2026-11-05T09:00:00+08:00', patient: 'pat-B1', tenant: TENANT_B }),
    ]);
    const r = await get('2026-11');
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('非壓瘡碼 Observation 不計入（只聚合壓瘡碼）', async () => {
    app = await boot(false, [
      wound({ eff: '2026-11-03T09:00:00+08:00', value: 'stage-2' }),
      fall({ eff: '2026-11-04T09:00:00+08:00', value: 'minor' }), // 跌倒碼，wound-stats 不計
    ]);
    expect((await get('2026-11')).body.total).toBe(1);
  });
});
