import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FLUID_INTAKE_CODE_SYSTEM, FLUID_ROUTE_SYSTEM } from '../src/fluid-intake/fluid-intake.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', volumeMl: 250, route: 'oral', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('FluidIntake（水分攝取紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'fi-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/fluid-intakes')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立攝取：201、專屬碼＋毫升(valueQuantity)＋途徑(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: FLUID_INTAKE_CODE_SYSTEM, code: 'fluid-intake-record' });
    expect(first.body.resource.valueQuantity).toMatchObject({ value: 250, unit: 'mL', code: 'mL' });
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: FLUID_ROUTE_SYSTEM, code: 'oral' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('數量範圍硬擋：0/超過上限/非整數/非數字 → 400', async () => {
    expect((await submit(body({ volumeMl: 0 }), 'v-0')).status).toBe(400);
    expect((await submit(body({ volumeMl: 2001 }), 'v-max')).status).toBe(400);
    expect((await submit(body({ volumeMl: 12.5 }), 'v-frac')).status).toBe(400);
    expect((await submit(body({ volumeMl: '250' }), 'v-str')).status).toBe(400);
  });

  it('途徑白名單；白名單外 → 400', async () => {
    expect((await submit(body({ route: 'tube' }), 'r-ok')).status).toBe(201);
    expect((await submit(body({ route: 'rectal' }), 'r-bad')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/fluid-intakes')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/fluid-intakes/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列攝取：只回本病人水分碼（評估種子 obs-A1 非水分 → 排除）', async () => {
    await submit(body({ volumeMl: 200, route: 'oral' }), 'l-1');
    await submit(body({ volumeMl: 300, route: 'tube' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('fluid-intake-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位水分攝取看板（跨住民） ──
  it('看板：回全租戶攝取（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', volumeMl: 150, route: 'iv' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/fluid-intakes/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('fluid-intake-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/fluid-intakes/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
