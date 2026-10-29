import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { REPOSITION_CODE_SYSTEM, SKIN_CHECK_SYSTEM } from '../src/reposition/reposition.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', position: 'left-lateral', skinCheck: 'intact', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Reposition（翻身擺位紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'rp-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/repositions')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立翻身：201、專屬碼＋姿勢(valueString)＋皮膚檢查(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: REPOSITION_CODE_SYSTEM, code: 'reposition-record' });
    expect(first.body.resource.valueString).toBe('left-lateral');
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: SKIN_CHECK_SYSTEM, code: 'intact' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('皮膚檢查選填：省略→預設 not-checked', async () => {
    const r = await submit(body({ skinCheck: undefined }), 'rp-def');
    expect(r.status).toBe(201);
    expect(r.body.resource.component[0].valueString).toBe('not-checked');
  });

  it('姿勢/皮膚白名單；白名單外 → 400', async () => {
    expect((await submit(body({ position: 'fowler', skinCheck: 'redness' }), 'rp-ok')).status).toBe(201);
    expect((await submit(body({ position: 'upside-down' }), 'rp-p')).status).toBe(400);
    expect((await submit(body({ skinCheck: 'bleeding' }), 'rp-s')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/repositions')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/repositions/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列翻身：只回本病人翻身碼（評估種子 obs-A1 非翻身 → 排除）', async () => {
    await submit(body({ position: 'supine' }), 'l-1');
    await submit(body({ position: 'right-lateral' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('reposition-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位翻身看板（跨住民） ──
  it('看板：回全租戶翻身（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', position: 'prone' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/repositions/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('reposition-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/repositions/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
