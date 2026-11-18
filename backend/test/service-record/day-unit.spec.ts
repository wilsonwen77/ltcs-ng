import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { FHIR_CLIENT } from '../../src/fhir/fhir-client.service';
import { FhirResource } from '../../src/tenant/tenant-authz.service';
import {
  DAY_SERVICE_ENCOUNTER_PROFILE,
  EVV_EXTENSION_URL,
  EVV_GEOLOCATION_EXTENSION_URL,
} from '../../src/service-record/service-record.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from '../fixtures';

/**
 * CR-11+12 服務紀錄「一案一天一張單」day-unit 端點測試。置於 test/service-record/ 子目錄
 * （避與既有 test/service-record.spec.ts 同目錄撞 R-CHECK-EXISTING；路徑含 service-record，`jest service-record` 可匹配）。
 * ServiceRecordModule 已接 app.module，day-unit 路由自動存在；FakeFhirStore 支援 transaction + identifier 搜尋。
 */
const token = (scope = 'user/Patient.r user/Encounter.c user/Observation.c') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

const validBody = (overrides: Record<string, unknown> = {}) => ({
  patientId: 'pat-A1',
  serviceDate: '2026-11-18',
  evv: {
    carsignin: '2026-11-18T08:00:00+08:00',
    signin: '2026-11-18T09:00:00+08:00',
    signout: '2026-11-18T16:00:00+08:00',
    carsignout: '2026-11-18T17:00:00+08:00',
  },
  gps: { carsignin: { lat: 25.03, long: 121.56 }, carsignout: { lat: 25.04, long: 121.57 } },
  fieldRecords: { 'food-texture': 'soft', 'lunch-amount': 'most', mood: 'happy', medication: 'self', 'toilet-frequency': 'once' },
  catheter: { 'tube-secured': true, 'site-clean': true, 'output-normal': false },
  vitals: { pulse: 72, temperature: 36.5 },
  note: '今日狀況穩定',
  ...overrides,
});

describe('DayServiceUnit（一案一天一張單）/service-records/day-unit', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  async function boot(leaky = false, extra: FhirResource[] = []): Promise<void> {
    store = new FakeFhirStore(leaky, [...SEED, ...extra]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }
  afterEach(async () => app?.close());

  const post = (payload: Record<string, unknown>, scope?: string) =>
    request(app.getHttpServer()).post('/service-records/day-unit')
      .set({ Authorization: `Bearer ${token(scope)}` }).send(payload);

  // ---- allow ----
  it('allow：建立當日當案 Encounter＋掛各紀錄＋EVV 四時間戳＋GPS → 201', async () => {
    await boot();
    const r = await post(validBody());
    expect(r.status).toBe(201);
    expect(r.body.created).toBe(true);
    expect(r.body.records).toBe(10); // 5 field + 3 catheter + 2 vitals
    const enc = r.body.encounter as FhirResource & {
      status?: string; meta?: { profile?: string[] }; subject?: { reference?: string };
      extension?: Array<{ url?: string; extension?: Array<{ url?: string; valueDateTime?: string; extension?: unknown[] }> }>;
    };
    expect(enc.resourceType).toBe('Encounter');
    expect(enc.status).toBe('finished');
    expect(enc.meta?.profile).toContain(DAY_SERVICE_ENCOUNTER_PROFILE);
    expect(enc.subject?.reference).toBe('Patient/pat-A1');
    // EVV 四段時間戳
    const evvExt = enc.extension?.find((e) => e.url === EVV_EXTENSION_URL);
    expect(evvExt).toBeDefined();
    const segs = (evvExt!.extension ?? []).map((s) => s.url);
    expect(segs).toEqual(['carsignin', 'signin', 'signout', 'carsignout']);
    // GPS 掛在 carsignin/carsignout
    const carsignin = evvExt!.extension!.find((s) => s.url === 'carsignin');
    const geo = (carsignin!.extension ?? []).find((g) => (g as { url?: string }).url === EVV_GEOLOCATION_EXTENSION_URL);
    expect(geo).toBeDefined();
  });

  it('allow：只打部分 EVV 段（缺下車）仍可建 201', async () => {
    await boot();
    const r = await post(validBody({
      evv: { carsignin: '2026-11-18T08:00:00+08:00', signin: '2026-11-18T09:00:00+08:00' },
      gps: { carsignin: { lat: 25.03, long: 121.56 } },
    }));
    expect(r.status).toBe(201);
  });

  // ---- 冪等 ----
  it('冪等：同內容重放 → 200 同一 Encounter（不重複落地）', async () => {
    await boot();
    const first = await post(validBody());
    const replay = await post(validBody());
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    expect(replay.body.encounter.id).toBe(first.body.encounter.id);
  });

  it('冪等：同案同日不同內容 → 409（同鍵不同內容衝突）', async () => {
    await boot();
    const first = await post(validBody());
    expect(first.status).toBe(201);
    const conflict = await post(validBody({ fieldRecords: { 'food-texture': 'pureed' } })); // 內容不同
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(conflict.body)).toContain('LTCS-DSU-409');
  });

  // ---- deny ----
  it('deny：缺 scope（無 Encounter.c）→ 403', async () => {
    await boot();
    expect((await post(validBody(), 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  it('deny：patient-scope 跨住民（token 綁 pat-A1、建 pat-A2）→ 403 CROSS-PATIENT', async () => {
    // pat-A2＝同租戶既有他住民（讓流程走到 compartment 檢查、非 readback mismatch）。
    await boot(false, [{ resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } } as unknown as FhirResource]);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.r patient/Encounter.c patient/Observation.c' } });
    const r = await request(app.getHttpServer()).post('/service-records/day-unit')
      .set({ Authorization: `Bearer ${patientToken}` }).send(validBody({ patientId: 'pat-A2' }));
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-PATIENT');
  });

  it('deny（租戶隔離）：leaky 跨租戶 Patient（建 pat-B1）→ 403 CROSS-TENANT', async () => {
    await boot(true);
    const r = await post(validBody({ patientId: 'pat-B1' }));
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('deny：非白名單 enum 值 → 400', async () => {
    await boot();
    expect((await post(validBody({ fieldRecords: { mood: 'ecstatic' } }))).status).toBe(400); // 非 MOOD 白名單
    expect((await post(validBody({ fieldRecords: { 'unknown-record': 'x' } }))).status).toBe(400); // 非白名單碼
  });

  it('deny：非法 EVV 順序（簽退早於簽到）→ 400', async () => {
    await boot();
    const r = await post(validBody({
      evv: { signin: '2026-11-18T16:00:00+08:00', signout: '2026-11-18T09:00:00+08:00' }, // signout < signin
      gps: {},
    }));
    expect(r.status).toBe(400);
  });

  it('deny：非法 EVV 時間（非 ISO）→ 400；非法 GPS 座標 → 400；非法 serviceDate → 400', async () => {
    await boot();
    expect((await post(validBody({ evv: { signin: 'not-a-time' }, gps: {} }))).status).toBe(400);
    expect((await post(validBody({ gps: { carsignin: { lat: 999, long: 121 } } }))).status).toBe(400);
    expect((await post(validBody({ serviceDate: '2026/11/18' }))).status).toBe(400);
  });

  // ---- dependency ----
  it('dependency：下游 search 回 malformed Bundle（非 searchset）→ 503（不假空）', async () => {
    await boot();
    jest.spyOn(store, 'search').mockResolvedValueOnce({ resourceType: 'Bundle', type: 'history', entry: [] } as unknown as FhirResource);
    const r = await post(validBody());
    expect(r.status).toBe(503);
  });
});
