import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { DASHBOARD_SOURCES, taipeiDateKey } from '../src/dashboard/dashboard.contract';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

type Src = keyof typeof DASHBOARD_SOURCES;

const NOW = new Date();
const nowIso = NOW.toISOString();
const twoDaysAgoIso = new Date(NOW.getTime() - 2 * 86_400_000).toISOString();
const oneMinAgoIso = new Date(NOW.getTime() - 60_000).toISOString();
const todayKey = taipeiDateKey(nowIso)!;
const day2Key = taipeiDateKey(twoDaysAgoIso)!;

function patient(id: string, tenant: string): FhirResource {
  return { resourceType: 'Patient', id, meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' } } as FhirResource;
}
function obs(id: string, src: Src, value: number | null, at: string, tenant: string, patientId: string): FhirResource {
  const s = DASHBOARD_SOURCES[src];
  return {
    resourceType: 'Observation',
    id,
    status: 'final',
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    code: { coding: [{ system: s.system, code: s.code }] },
    subject: { reference: `Patient/${patientId}` },
    effectiveDateTime: at,
    ...(value !== null ? { valueQuantity: { value, unit: 'x' } } : {}),
  } as FhirResource;
}

/** 種子：租戶 A 兩位住民＋各類今日/舊紀錄；租戶 B 一位住民＋今日紀錄（證隔離不計入）。 */
const SEED: FhirResource[] = [
  patient('pat-A1', TENANT_A),
  patient('pat-A2', TENANT_A),
  patient('pat-B1', TENANT_B),
  // 水分：今日 250+150=400（2 筆）；舊日 999 不計入今日
  obs('f-a1', 'fluid', 250, nowIso, TENANT_A, 'pat-A1'),
  obs('f-a2', 'fluid', 150, nowIso, TENANT_A, 'pat-A2'),
  obs('f-old', 'fluid', 999, twoDaysAgoIso, TENANT_A, 'pat-A1'),
  // 血糖：今日 120(早)、140(晚)→平均 130、最新 140；兩日前 100
  obs('g-a1', 'glucose', 120, oneMinAgoIso, TENANT_A, 'pat-A1'),
  obs('g-a2', 'glucose', 140, nowIso, TENANT_A, 'pat-A2'),
  obs('g-old', 'glucose', 100, twoDaysAgoIso, TENANT_A, 'pat-A1'),
  // 翻身：今日 3 次；舊 1 次不計
  obs('r-1', 'reposition', null, nowIso, TENANT_A, 'pat-A1'),
  obs('r-2', 'reposition', null, nowIso, TENANT_A, 'pat-A1'),
  obs('r-3', 'reposition', null, nowIso, TENANT_A, 'pat-A2'),
  obs('r-old', 'reposition', null, twoDaysAgoIso, TENANT_A, 'pat-A1'),
  // 租戶 B：今日水分 500、血糖 300（不得計入 A）
  obs('f-b', 'fluid', 500, nowIso, TENANT_B, 'pat-B1'),
  obs('g-b', 'glucose', 300, nowIso, TENANT_B, 'pat-B1'),
];

const userToken = (scope = 'user/Patient.rs user/Observation.rs') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('Dashboard（照護總覽彙總）endpoint', () => {
  let app: INestApplication;

  async function boot(leaky: boolean): Promise<void> {
    const store = new FakeFhirStore(leaky, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }

  afterEach(async () => app?.close());

  const get = (scope?: string) =>
    request(app.getHttpServer()).get('/dashboard/summary').set({ Authorization: `Bearer ${userToken(scope)}` });

  it('allow：user 層回正確彙總（水分今日總量/筆數、血糖最新+週趨勢、翻身今日、住民數）', async () => {
    await boot(false);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.residents.total).toBe(2);
    expect(r.body.fluidIntake).toMatchObject({ todayTotalMl: 400, count: 2 });
    expect(r.body.glucose.latestMgdl).toBe(140);
    expect(r.body.reposition.todayCount).toBe(3);
    expect(r.body.glucose.weeklyTrend).toHaveLength(7);
    const today = r.body.glucose.weeklyTrend.find((d: { date: string }) => d.date === todayKey);
    expect(today).toMatchObject({ avgMgdl: 130, count: 2 });
    const d2 = r.body.glucose.weeklyTrend.find((d: { date: string }) => d.date === day2Key);
    expect(d2).toMatchObject({ avgMgdl: 100, count: 1 });
  });

  it('dependency（租戶隔離，C-01 fail-closed）：下游 compartment 外洩(leaky) 跨租戶 → 403 CROSS-TENANT（拒服務、不默默過濾）', async () => {
    await boot(true); // 下游回傳跨租戶全部；BFF 逐物件 enforce 一律 fail-closed 擋下
    const r = await get();
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('租戶隔離（正常下游）：租戶 B 的水分/血糖不計入 A（allow 已證，額外明證總量/最新值不被汙染）', async () => {
    await boot(false); // 正常 HAPI 依 _security 過濾，B 不回傳
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.fluidIntake.todayTotalMl).toBe(400); // 非 900（不含 B 的 500）
    expect(r.body.glucose.latestMgdl).toBe(140); // 非 300（不含 B）
    expect(r.body.residents.total).toBe(2); // 只算 A 兩位
  });

  it('deny：patient 層 token → 403（機構總覽不供個人端）', async () => {
    await boot(false);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Observation.rs' } });
    const r = await request(app.getHttpServer()).get('/dashboard/summary').set({ Authorization: `Bearer ${patientToken}` });
    expect(r.status).toBe(403);
  });

  it('deny：缺 Observation.r → 403；缺 Patient.r → 403', async () => {
    await boot(false);
    expect((await get('user/Patient.rs')).status).toBe(403);
    expect((await get('user/Observation.rs')).status).toBe(403);
  });
});
