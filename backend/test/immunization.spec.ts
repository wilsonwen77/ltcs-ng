import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const token = (scope = 'user/Patient.r user/Immunization.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', vaccine: '流感疫苗', ...overrides });

describe('Immunization（疫苗接種）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'im-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/immunizations')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立接種：201、vaccineCode.text＋預設 completed；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Immunization');
    expect(first.body.resource.status).toBe('completed');
    expect(first.body.resource.vaccineCode.text).toBe('流感疫苗');
    expect(first.body.resource.patient.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('not-done 需附原因：缺原因 → 400；帶原因 → statusReason 落地', async () => {
    expect((await submit(body({ status: 'not-done' }), 'nd-0')).status).toBe(400);
    const nd = await submit(body({ status: 'not-done', notDoneReason: '個案發燒暫緩' }), 'nd-1');
    expect(nd.status).toBe(201);
    expect(nd.body.resource.status).toBe('not-done');
    expect(nd.body.resource.statusReason.text).toBe('個案發燒暫緩');
    expect((await submit(body({ status: 'pending' }), 'nd-x')).status).toBe(400);
  });

  it('lotNumber 可帶；缺疫苗名稱/Idempotency-Key/非法 patientId → 400', async () => {
    const lot = await submit(body({ lotNumber: 'FLU-2026-A' }), 'lot-1');
    expect(lot.body.resource.lotNumber).toBe('FLU-2026-A');
    expect((await submit(body({ vaccine: '' }), 'v-0')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/immunizations')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Immunization.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Immunization.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Immunization.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Immunization.r') =>
    request(app.getHttpServer()).get(`/immunizations/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列接種：只回本病人 Immunization', async () => {
    await submit(body({ vaccine: '流感疫苗' }), 'l-1');
    await submit(body({ vaccine: 'COVID-19 疫苗' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.patient.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 Immunization.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });
});
