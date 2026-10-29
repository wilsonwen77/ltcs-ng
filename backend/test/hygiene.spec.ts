import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { HYGIENE_CODE_SYSTEM, SKIN_OBS_SYSTEM } from '../src/hygiene/hygiene.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', hygieneType: 'bed-bath', skinObservation: 'normal', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Hygiene（沐浴清潔照護紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'hy-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/hygienes')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立清潔：201、專屬碼＋類型(valueString)＋皮膚觀察(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit(body({ skinObservation: 'redness' }));
    const replay = await submit(body({ skinObservation: 'redness' }));
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: HYGIENE_CODE_SYSTEM, code: 'hygiene-record' });
    expect(first.body.resource.valueString).toBe('bed-bath');
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: SKIN_OBS_SYSTEM, code: 'redness' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('皮膚觀察選填：省略→預設 not-observed', async () => {
    const r = await submit(body({ skinObservation: undefined }), 'hy-def');
    expect(r.status).toBe(201);
    expect(r.body.resource.component[0].valueString).toBe('not-observed');
  });

  it('類型/皮膚白名單；白名單外 → 400', async () => {
    expect((await submit(body({ hygieneType: 'shower', skinObservation: 'dry' }), 'hy-ok')).status).toBe(201);
    expect((await submit(body({ hygieneType: 'sauna' }), 'hy-t')).status).toBe(400);
    expect((await submit(body({ skinObservation: 'glowing' }), 'hy-s')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/hygienes')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/hygienes/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列清潔：只回本病人清潔碼（評估種子 obs-A1 非清潔 → 排除）', async () => {
    await submit(body({ hygieneType: 'oral-care' }), 'l-1');
    await submit(body({ hygieneType: 'perineal-care' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('hygiene-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位清潔看板（跨住民） ──
  it('看板：回全租戶清潔（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', hygieneType: 'hair-wash' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/hygienes/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('hygiene-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/hygienes/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
