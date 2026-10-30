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
function obs(
  id: string,
  src: Src,
  value: number | null,
  at: string,
  tenant: string,
  patientId: string,
  unitOverride?: { system?: string; code?: string },
): FhirResource {
  const s = DASHBOARD_SOURCES[src] as { system: string; code: string; ucumSystem?: string; unitCode?: string };
  const q =
    value === null
      ? undefined
      : {
          value,
          unit: unitOverride?.code ?? s.unitCode ?? 'x',
          system: unitOverride?.system ?? s.ucumSystem ?? 'http://unitsofmeasure.org',
          code: unitOverride?.code ?? s.unitCode ?? 'x',
        };
  return {
    resourceType: 'Observation',
    id,
    status: 'final',
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    code: { coding: [{ system: s.system, code: s.code }] },
    subject: { reference: `Patient/${patientId}` },
    effectiveDateTime: at,
    ...(q ? { valueQuantity: q } : {}),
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

const userToken = (scope = 'user/Patient.rs user/Observation.rs user/Condition.rs') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

const CLINICAL_STATUS_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-clinical';
/** 建 active Condition（severity.text 承載嚴重度，與 condition 模組一致）。 */
function condition(id: string, tenant: string, patientId: string, severity: 'mild' | 'moderate' | 'severe' | null): FhirResource {
  return {
    resourceType: 'Condition',
    id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    clinicalStatus: { coding: [{ system: CLINICAL_STATUS_SYSTEM, code: 'active' }] },
    subject: { reference: `Patient/${patientId}` },
    ...(severity ? { severity: { text: severity } } : {}),
  } as FhirResource;
}

describe('Dashboard（照護總覽彙總）endpoint', () => {
  let app: INestApplication;

  async function boot(leaky: boolean, seed: FhirResource[] = SEED): Promise<void> {
    const store = new FakeFhirStore(leaky, seed);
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
    // SEED 無 Condition → 全部住民歸 stable
    expect(r.body.conditionDistribution).toEqual({ critical: 0, watch: 0, stable: 2 });
  });

  it('狀況分佈：逐住民取最高 active 問題嚴重度分桶（severe→危急、moderate→觀察、mild/無→穩定）', async () => {
    const seed: FhirResource[] = [
      patient('pat-A1', TENANT_A),
      patient('pat-A2', TENANT_A),
      patient('pat-A3', TENANT_A),
      // A1 同時 severe+moderate → 取最高 severe → critical
      condition('c-a1-s', TENANT_A, 'pat-A1', 'severe'),
      condition('c-a1-m', TENANT_A, 'pat-A1', 'moderate'),
      // A2 moderate → watch
      condition('c-a2', TENANT_A, 'pat-A2', 'moderate'),
      // A3 mild → 不升桶 → stable
      condition('c-a3', TENANT_A, 'pat-A3', 'mild'),
    ];
    await boot(false, seed);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.residents.total).toBe(3);
    expect(r.body.conditionDistribution).toEqual({ critical: 1, watch: 1, stable: 1 });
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
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Observation.rs patient/Condition.rs' } });
    const r = await request(app.getHttpServer()).get('/dashboard/summary').set({ Authorization: `Bearer ${patientToken}` });
    expect(r.status).toBe(403);
  });

  it('deny：缺 Observation.r / 缺 Patient.r / 缺 Condition.r → 403', async () => {
    await boot(false);
    expect((await get('user/Patient.rs user/Condition.rs')).status).toBe(403); // 缺 Observation.r
    expect((await get('user/Observation.rs user/Condition.rs')).status).toBe(403); // 缺 Patient.r
    expect((await get('user/Patient.rs user/Observation.rs')).status).toBe(403); // 缺 Condition.r
  });

  // ── Codex 退修回歸：Major 2（最新值時序）、Minor 2（單位守衛）──
  it('血糖最新值用 epoch 時序（非字串字典序）：+08:00 早於同日 Z 的較晚實例', async () => {
    // 09:00+08:00 = 01:00Z（較早）；02:00Z = 10:00+08（較晚）。字串字典序會誤選前者。
    const earlier = '2026-10-30T09:00:00+08:00';
    const later = '2026-10-30T02:00:00Z';
    const seed: FhirResource[] = [
      patient('pat-A1', TENANT_A),
      obs('g-str', 'glucose', 111, earlier, TENANT_A, 'pat-A1'),
      obs('g-num', 'glucose', 222, later, TENANT_A, 'pat-A1'),
    ];
    await boot(false, seed);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.glucose.latestMgdl).toBe(222); // epoch 較晚者；若用字串字典序會誤得 111
  });

  it('單位守衛：錯單位（如水分 L、血糖 mmol/L）不納入聚合', async () => {
    const seed: FhirResource[] = [
      patient('pat-A1', TENANT_A),
      obs('f-ml', 'fluid', 200, nowIso, TENANT_A, 'pat-A1'), // 正確 mL → 計入
      obs('f-L', 'fluid', 5, nowIso, TENANT_A, 'pat-A1', { code: 'L' }), // 錯單位 L → 排除
      obs('g-ok', 'glucose', 130, nowIso, TENANT_A, 'pat-A1'), // 正確 mg/dL → 計入
      obs('g-mmol', 'glucose', 7, nowIso, TENANT_A, 'pat-A1', { code: 'mmol/L' }), // 錯單位 → 排除
    ];
    await boot(false, seed);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.fluidIntake).toMatchObject({ todayTotalMl: 200, count: 1 }); // 不含 L 的 5
    const today = r.body.glucose.weeklyTrend.find((d: { date: string }) => d.date === todayKey);
    expect(today).toMatchObject({ avgMgdl: 130, count: 1 }); // 不含 mmol/L
  });
});
