import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { GLUCOSE_CODE_SYSTEM, GLUCOSE_TIMING_SYSTEM } from '../src/glucose/glucose.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', valueMgdl: 110, timing: 'fasting', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Glucose（血糖監測紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'gl-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/glucoses')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立血糖：201、專屬碼＋mg/dL(valueQuantity)＋時機(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit(body({ valueMgdl: 212, timing: 'post-meal' }));
    const replay = await submit(body({ valueMgdl: 212, timing: 'post-meal' }));
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: GLUCOSE_CODE_SYSTEM, code: 'glucose-record' });
    expect(first.body.resource.valueQuantity).toMatchObject({ value: 212, unit: 'mg/dL', code: 'mg/dL' });
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: GLUCOSE_TIMING_SYSTEM, code: 'post-meal' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('數值範圍硬擋：過低/過高/非整數/非數字 → 400', async () => {
    expect((await submit(body({ valueMgdl: 19 }), 'v-lo')).status).toBe(400);
    expect((await submit(body({ valueMgdl: 601 }), 'v-hi')).status).toBe(400);
    expect((await submit(body({ valueMgdl: 99.5 }), 'v-frac')).status).toBe(400);
    expect((await submit(body({ valueMgdl: '110' }), 'v-str')).status).toBe(400);
  });

  it('時機白名單；白名單外 → 400', async () => {
    expect((await submit(body({ timing: 'bedtime' }), 't-ok')).status).toBe(201);
    expect((await submit(body({ timing: 'midnight' }), 't-bad')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/glucoses')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/glucoses/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列血糖：只回本病人血糖碼（評估種子 obs-A1 非血糖 → 排除）', async () => {
    await submit(body({ valueMgdl: 95, timing: 'fasting' }), 'l-1');
    await submit(body({ valueMgdl: 160, timing: 'post-meal' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('glucose-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位血糖看板（跨住民） ──
  it('看板：回全租戶血糖（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', valueMgdl: 240, timing: 'random' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/glucoses/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('glucose-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/glucoses/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
