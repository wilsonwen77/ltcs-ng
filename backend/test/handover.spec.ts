import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { SHIFT_SYSTEM } from '../src/handover/handover.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Communication.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', shift: 'day', note: '血壓偏高，已通知護理師追蹤', ...overrides });
// 第二位同租戶住民，供單位看板跨住民測試。
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Handover（交班紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'h-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/handovers')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立交班：201、班別＋payload＋預設 routine；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Communication');
    expect(first.body.resource.category[0].coding[0]).toMatchObject({ system: SHIFT_SYSTEM, code: 'day' });
    expect(first.body.resource.payload[0].contentString).toBe('血壓偏高，已通知護理師追蹤');
    expect(first.body.resource.priority).toBe('routine');
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('3 班別皆可建；白名單外班別 → 400；urgent 優先度可帶', async () => {
    for (const s of ['day', 'evening', 'night']) {
      expect((await submit(body({ shift: s }), `s-${s}`)).status).toBe(201);
    }
    expect((await submit(body({ shift: 'midnight' }), 's-x')).status).toBe(400);
    const urgent = await submit(body({ priority: 'urgent' }), 's-u');
    expect(urgent.body.resource.priority).toBe('urgent');
    expect((await submit(body({ priority: 'whenever' }), 's-p')).status).toBe(400);
  });

  it('缺交班內容 → 400；缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    expect((await submit(body({ note: '' }), 'n-1')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/handovers')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Communication.c 或 .r → 403', async () => {
    expect((await submit(body(), 'd-1', 'user/Patient.r user/Communication.r')).status).toBe(403);
    expect((await submit(body(), 'd-2', 'user/Patient.r user/Communication.c')).status).toBe(403);
  });

  // ── 列個案交班 ──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Communication.r') =>
    request(app.getHttpServer()).get(`/handovers/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列交班：只回本病人 completed Communication', async () => {
    await submit(body({ shift: 'day' }), 'l-1');
    await submit(body({ shift: 'night', note: '夜間安穩' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.subject.reference).toBe('Patient/pat-A1');
      expect(e.status).toBe('completed');
    }
  });

  it('deny：列表缺 Communication.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });

  // ── 單位交班看板（跨住民） ──
  it('看板：回全租戶交班（跨住民 pat-A1＋pat-A2）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', note: 'A2 進食正常' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/handovers/board')
      .set({ Authorization: `Bearer ${token('user/Communication.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    const subjects = board.body.entries.map((e: { subject: { reference: string } }) => e.subject.reference).sort();
    expect(subjects).toEqual(['Patient/pat-A1', 'Patient/pat-A2']);
  });

  it('看板 deny：patient 層 token → 403（不得跨病人）', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Communication.r' } });
    const r = await request(app.getHttpServer()).get('/handovers/board').set({ Authorization: `Bearer ${patientToken}` });
    expect(r.status).toBe(403);
  });
});
