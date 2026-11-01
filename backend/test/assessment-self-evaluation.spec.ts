import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B } from './fixtures';

const token = (tenant = TENANT_A, scope = 'user/QuestionnaireResponse.cr') =>
  mintToken({ tenant, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({
  serviceType: 'home', section: 'rights', questionCode: 'rights-001', questionText: '是否完成告知？', answer: true,
  status: 'in-progress', ...overrides,
});

describe('Assessment self-evaluation skeleton', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterEach(async () => app.close());

  it('creates and replays one item without score or money', async () => {
    const first = await request(app.getHttpServer()).post('/assessment-self-evaluations').set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'se-1' }).send(body());
    const replay = await request(app.getHttpServer()).post('/assessment-self-evaluations').set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'se-1' }).send(body());
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource.item[0].answer[0].valueBoolean).toBe(true);
    expect(first.body.resource.score).toBeUndefined();
    expect(first.body.resource.total).toBeUndefined();
  });

  it('validates structural enums and evidence references', async () => {
    const base = { Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'se-2' };
    expect((await request(app.getHttpServer()).post('/assessment-self-evaluations').set(base).send(body({ serviceType: 'comprehensive' }))).status).toBe(400);
    expect((await request(app.getHttpServer()).post('/assessment-self-evaluations').set(base).send(body({ evidenceRefs: ['Patient/pat-A1'] }))).status).toBe(400);
  });

  it('lists only tenant-owned records and filters service type', async () => {
    await request(app.getHttpServer()).post('/assessment-self-evaluations').set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'se-a' }).send(body());
    await request(app.getHttpServer()).post('/assessment-self-evaluations').set({ Authorization: `Bearer ${token(TENANT_B)}`, 'Idempotency-Key': 'se-b' }).send(body({ serviceType: 'community' }));
    const own = await request(app.getHttpServer()).get('/assessment-self-evaluations/active?serviceType=home').set({ Authorization: `Bearer ${token()}` });
    expect(own.status).toBe(200);
    expect(own.body.total).toBe(1);
    expect(own.body.entries[0].meta.security.some((x: any) => x.code === TENANT_A)).toBe(true);
  });

  it('requires QuestionnaireResponse read and create scopes', async () => {
    const noCreate = await request(app.getHttpServer()).post('/assessment-self-evaluations').set({ Authorization: `Bearer ${token(TENANT_A, 'user/QuestionnaireResponse.r')}`, 'Idempotency-Key': 'se-deny' }).send(body());
    expect(noCreate.status).toBe(403);
  });
});
