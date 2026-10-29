import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CONDITION_CATEGORY_SYSTEM } from '../src/condition/condition.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/Condition.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', problem: '第二型糖尿病', category: 'problem-list-item', ...overrides });

describe('Condition（問題清單）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'co-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/conditions')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立問題：201、code.text＋分類；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Condition');
    expect(first.body.resource.code.text).toBe('第二型糖尿病');
    expect(first.body.resource.category[0].coding[0]).toMatchObject({ system: CONDITION_CATEGORY_SYSTEM, code: 'problem-list-item' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('分類白名單；白名單外 → 400；severity 可帶、非法 → 400', async () => {
    expect((await submit(body({ category: 'encounter-diagnosis' }), 'c-1')).status).toBe(201);
    expect((await submit(body({ category: 'random' }), 'c-x')).status).toBe(400);
    const sev = await submit(body({ severity: 'severe' }), 'c-s');
    expect(sev.body.resource.severity.text).toBe('severe');
    expect((await submit(body({ severity: 'critical' }), 'c-sx')).status).toBe(400);
  });

  it('缺問題 → 400；缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    expect((await submit(body({ problem: '' }), 'p-0')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/conditions')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Condition.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Condition.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Condition.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Condition.r') =>
    request(app.getHttpServer()).get(`/conditions/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列問題：只回本病人 Condition', async () => {
    await submit(body({ problem: '高血壓' }), 'l-1');
    await submit(body({ problem: '失智症', category: 'encounter-diagnosis' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.subject.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 Condition.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });
});
