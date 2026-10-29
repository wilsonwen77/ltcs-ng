import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { PAIN_CODE_SYSTEM, PAIN_SITE_SYSTEM } from '../src/pain/pain.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', score: 6, site: 'back', ...overrides });

describe('Pain（疼痛評估）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'pn-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/pain-assessments')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立疼痛：201、專屬碼＋分數(valueInteger)＋部位(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: PAIN_CODE_SYSTEM, code: 'pain-score-nrs' });
    expect(first.body.resource.valueInteger).toBe(6);
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: PAIN_SITE_SYSTEM, code: 'back' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('分數值域 0–10：邊界 0/10 可、11/-1/非整數 → 400；部位白名單外 → 400', async () => {
    expect((await submit(body({ score: 0 }), 's-0')).status).toBe(201);
    expect((await submit(body({ score: 10, site: 'head' }), 's-10')).status).toBe(201);
    expect((await submit(body({ score: 11 }), 's-11')).status).toBe(400);
    expect((await submit(body({ score: -1 }), 's-n')).status).toBe(400);
    expect((await submit(body({ score: 5.5 }), 's-f')).status).toBe(400);
    expect((await submit(body({ site: 'toe' }), 's-x')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/pain-assessments')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/pain-assessments/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列疼痛：只回本病人疼痛碼（評估種子 obs-A1 非疼痛 → 排除）', async () => {
    await submit(body({ score: 3 }), 'l-1');
    await submit(body({ score: 7, site: 'joints' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('pain-score-nrs');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  it('deny：列表缺 Observation.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Encounter.r')).status).toBe(403);
  });
});
