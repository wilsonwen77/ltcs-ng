import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import {
  RESPITE_CODE_SYSTEM,
  RESPITE_OUTDOOR_EXTENSION_URL,
  RESPITE_SERVICE_SETTING_SYSTEM,
} from '../src/respite/respite.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

/**
 * 喘息服務紀錄端點（Observation 記錄骨架）安全與正確性。
 * 鏡像 fall/glucose 範式：專屬碼辨識＋病人隔離＋型態白名單硬擋＋時段硬擋＋長照3.0 戶外旗標＋deny。
 * 🔴 僅記錄骨架，無給付碼/金額（紅線）。
 */
const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const START = '2026-11-03T09:00:00+08:00';
const END = '2026-11-03T13:00:00+08:00';
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', setting: 'day-care', start: START, end: END, ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Respite（喘息服務紀錄）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED, patA2]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'r-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/respites')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立喘息：201、專屬碼＋服務時段(effectivePeriod)＋型態(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: RESPITE_CODE_SYSTEM, code: 'respite-service-record' });
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: RESPITE_SERVICE_SETTING_SYSTEM, code: 'day-care' });
    expect(first.body.resource.effectivePeriod).toEqual({ start: START, end: END });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('型態白名單：5 場域碼皆可建（接 Lane-G RespiteServiceSetting）；白名單外 → 400 硬擋', async () => {
    const settings = ['home', 'day-care', 'residential', 'small-scale-night', 'community-station'];
    for (let i = 0; i < settings.length; i++) {
      const r = await submit(body({ setting: settings[i] }), `set-${i}`);
      expect(r.status).toBe(201);
      expect(r.body.resource.component[0].code.coding[0].code).toBe(settings[i]);
    }
    expect((await submit(body({ setting: 'hospital' }), 'set-x')).status).toBe(400);
    expect((await submit(body({ setting: 'outdoor-extension' }), 'set-flag')).status).toBe(400); // 旗標非場域桶
    expect((await submit(body({ setting: '' }), 'set-empty')).status).toBe(400);
  });

  it('服務時段硬擋：缺 start/end、非 ISO、end 不晚於 start → 400', async () => {
    expect((await submit(body({ start: undefined }), 't-1')).status).toBe(400);
    expect((await submit(body({ end: undefined }), 't-2')).status).toBe(400);
    expect((await submit(body({ start: 'not-a-date' }), 't-3')).status).toBe(400);
    expect((await submit(body({ start: END, end: START }), 't-4')).status).toBe(400); // end <= start
    expect((await submit(body({ start: START, end: START }), 't-5')).status).toBe(400); // 相等亦擋
  });

  it('長照3.0 戶外延伸旗標：home 可標記（readback 帶 extension）；非 home 標記 → 400', async () => {
    const home = await submit(body({ setting: 'home', outdoorExtension: true }), 'out-home');
    expect(home.status).toBe(201);
    expect(home.body.resource.extension).toContainEqual(expect.objectContaining({
      url: RESPITE_OUTDOOR_EXTENSION_URL, valueBoolean: true,
    }));
    // 非 home 不得標記戶外延伸
    expect((await submit(body({ setting: 'day-care', outdoorExtension: true }), 'out-day')).status).toBe(400);
    // 非 boolean → 400
    expect((await submit(body({ setting: 'home', outdoorExtension: 'yes' }), 'out-bad')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/respites')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/respites/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列喘息：只回本病人喘息碼（評估種子 obs-A1 非喘息 → 排除）', async () => {
    await submit(body({ setting: 'home' }), 'l-1');
    await submit(body({ setting: 'community-station' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('respite-service-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  it('病人隔離 deny：patient 層列他病人 → 403；列表缺 Observation.r → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Observation.rs' } });
    const crossPatient = await request(app.getHttpServer()).get('/respites/active?patientId=pat-A2')
      .set({ Authorization: `Bearer ${patientToken}` });
    expect(crossPatient.status).toBe(403);
    expect((await list('pat-A1', 'user/Patient.r user/Encounter.r')).status).toBe(403);
  });
});
