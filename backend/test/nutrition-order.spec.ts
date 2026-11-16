import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { DIET_TYPE_SYSTEM } from '../src/nutrition-order/nutrition-order.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/NutritionOrder.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({ patientId: 'pat-A1', dietType: 'diabetic', ...overrides });

describe('NutritionOrder（飲食醫囑）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'd-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/nutrition-orders')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立飲食醫囑：201、oralDiet.type 餐型＋status active；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('NutritionOrder');
    expect(first.body.resource.status).toBe('active');
    expect(first.body.resource.oralDiet.type[0].coding[0]).toMatchObject({ system: DIET_TYPE_SYSTEM, code: 'diabetic' });
    expect(first.body.resource.patient.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('🔴 冪等衝突：同 key 換 dietType → 409（同鍵不同內容，不得靜默回原 200）', async () => {
    const first = await submit(body({ dietType: 'diabetic' }), 'no-conf');
    expect(first.status).toBe(201);
    const conflict = await submit(body({ dietType: 'renal' }), 'no-conf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-NUTRITION-409-IDEMPOTENCY-CONFLICT');
  });

  it('餐型白名單全可建；白名單外 → 400', async () => {
    for (const d of ['regular', 'soft', 'pureed', 'liquid', 'low-salt', 'renal', 'tube-feeding']) {
      expect((await submit(body({ dietType: d }), `d-${d}`)).status).toBe(201);
    }
    expect((await submit(body({ dietType: 'keto' }), 'd-x')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/nutrition-orders')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 NutritionOrder.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/NutritionOrder.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/NutritionOrder.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/NutritionOrder.r') =>
    request(app.getHttpServer()).get(`/nutrition-orders/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列飲食醫囑：只回本病人 active NutritionOrder', async () => {
    await submit(body({ dietType: 'regular' }), 'l-1');
    await submit(body({ dietType: 'low-fat' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.patient.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 NutritionOrder.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });
});
