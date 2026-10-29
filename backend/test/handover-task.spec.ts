import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Task.cru') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', description: '3 床傷口下班前換藥', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('HandoverTask（交班待辦）endpoint', () => {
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

  const create = (payload: Record<string, unknown> = body(), idemKey = 'tk-1', scope?: string) =>
    request(app.getHttpServer()).post('/handover-tasks')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey }).send(payload);
  const setStatus = (id: string, status: unknown, scope?: string) =>
    request(app.getHttpServer()).post(`/handover-tasks/${encodeURIComponent(id)}/status`)
      .set({ Authorization: `Bearer ${token(scope)}` }).send({ status });

  it('建立待辦：201、status=requested＋description；同 key 重放→200 同一筆', async () => {
    const first = await create();
    const replay = await create();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Task');
    expect(first.body.resource.status).toBe('requested');
    expect(first.body.resource.description).toBe('3 床傷口下班前換藥');
    expect(first.body.resource.for.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('推進狀態：requested→completed；不合法狀態 → 400；找不到 → 400', async () => {
    const t = await create(body(), 'tk-c');
    const done = await setStatus(t.body.resource.id, 'completed');
    expect(done.status).toBe(200);
    expect(done.body.resource.status).toBe('completed');
    expect((await setStatus(t.body.resource.id, 'requested')).status).toBe(400); // 不在推進白名單
    expect((await setStatus(t.body.resource.id, 'banana')).status).toBe(400);
    expect((await setStatus('no-such-task', 'completed')).body.code).toBe('LTCS-TASK-400-NOT-FOUND');
  });

  it('缺內容 → 400；缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    expect((await create(body({ description: '' }), 'd-1')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/handover-tasks')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await create(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：建立缺 Task.c → 403；推進缺 Task.u → 403', async () => {
    expect((await create(body(), 'dn-1', 'user/Patient.r user/Task.r')).status).toBe(403);
    const t = await create(body(), 'dn-2');
    expect((await setStatus(t.body.resource.id, 'completed', 'user/Patient.r user/Task.r')).status).toBe(403);
  });

  // ── 列個案待辦 ──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Task.r') =>
    request(app.getHttpServer()).get(`/handover-tasks/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列待辦：只回本病人 Task', async () => {
    await create(body({ description: '甲' }), 'l-1');
    await create(body({ description: '乙', priority: 'urgent' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.for.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 Task.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });

  // ── 單位待辦看板（跨住民） ──
  it('看板：回全租戶待辦；status=requested 過濾只回未完成', async () => {
    await create(body({ patientId: 'pat-A1', description: 'A1 換藥' }), 'bd-1');
    const t2 = await create(body({ patientId: 'pat-A2', description: 'A2 翻身' }), 'bd-2');
    await setStatus(t2.body.resource.id, 'completed');
    const all = await request(app.getHttpServer()).get('/handover-tasks/board')
      .set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    const open = await request(app.getHttpServer()).get('/handover-tasks/board?status=requested')
      .set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(open.body.total).toBe(1);
    expect(open.body.entries[0].for.reference).toBe('Patient/pat-A1');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Task.r' } });
    const r = await request(app.getHttpServer()).get('/handover-tasks/board').set({ Authorization: `Bearer ${patientToken}` });
    expect(r.status).toBe(403);
  });
});
