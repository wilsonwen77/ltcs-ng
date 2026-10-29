import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/AllergyIntolerance.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', substance: '盤尼西林', category: 'medication', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Allergy（過敏）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'al-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/allergies')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立過敏：201、code.text＋分類＋預設 low；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('AllergyIntolerance');
    expect(first.body.resource.code.text).toBe('盤尼西林');
    expect(first.body.resource.category).toContain('medication');
    expect(first.body.resource.criticality).toBe('low');
    expect(first.body.resource.patient.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('分類白名單全可建；白名單外 → 400；criticality high 可帶', async () => {
    for (const c of ['medication', 'food', 'environment', 'biologic']) {
      expect((await submit(body({ category: c }), `c-${c}`)).status).toBe(201);
    }
    expect((await submit(body({ category: 'weather' }), 'c-x')).status).toBe(400);
    const high = await submit(body({ criticality: 'high' }), 'c-h');
    expect(high.body.resource.criticality).toBe('high');
    expect((await submit(body({ criticality: 'extreme' }), 'c-e')).status).toBe(400);
  });

  it('缺過敏原 → 400；缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    expect((await submit(body({ substance: '' }), 's-1')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/allergies')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 AllergyIntolerance.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/AllergyIntolerance.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/AllergyIntolerance.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/AllergyIntolerance.r') =>
    request(app.getHttpServer()).get(`/allergies/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列過敏：只回本病人 AllergyIntolerance', async () => {
    await submit(body({ substance: '盤尼西林' }), 'l-1');
    await submit(body({ substance: '花生', category: 'food' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.patient.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 AllergyIntolerance.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });

  // ── 單位過敏看板（跨住民） ──
  it('看板：回全租戶過敏（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1', substance: '盤尼西林' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', substance: '花生', category: 'food' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/allergies/board')
      .set({ Authorization: `Bearer ${token('user/AllergyIntolerance.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    expect(board.body.entries.map((e: { patient: { reference: string } }) => e.patient.reference).sort())
      .toEqual(['Patient/pat-A1', 'Patient/pat-A2']);
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/AllergyIntolerance.r' } });
    expect((await request(app.getHttpServer()).get('/allergies/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
