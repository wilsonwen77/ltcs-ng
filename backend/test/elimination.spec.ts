import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { ELIMINATION_CODE_SYSTEM, ELIMINATION_TRAIT_SYSTEM } from '../src/elimination/elimination.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', kind: 'bowel', trait: 'stool-normal', ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Elimination（排泄照護紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'el-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/eliminations')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立排便：201、專屬碼＋種類(valueString)＋性狀/失禁(component)；同 key 重放→200 同一筆', async () => {
    const first = await submit(body({ continence: 'incontinent' }));
    const replay = await submit(body({ continence: 'incontinent' }));
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: ELIMINATION_CODE_SYSTEM, code: 'elimination-record' });
    expect(first.body.resource.valueString).toBe('bowel');
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: ELIMINATION_TRAIT_SYSTEM, code: 'stool-normal' });
    expect(first.body.resource.component[1].valueString).toBe('incontinent');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('失禁註記選填：省略→預設 continent', async () => {
    const r = await submit(body(), 'el-def');
    expect(r.status).toBe(201);
    expect(r.body.resource.component[1].valueString).toBe('continent');
  });

  it('種類×性狀一致性硬擋：排便配尿液性狀/排尿配糞便性狀 → 400 MISMATCH；none 皆可', async () => {
    expect((await submit(body({ kind: 'bowel', trait: 'urine-blood' }), 'm-1')).body.code).toBe('LTCS-ELIM-400-KIND-TRAIT-MISMATCH');
    expect((await submit(body({ kind: 'urine', trait: 'stool-hard' }), 'm-2')).body.code).toBe('LTCS-ELIM-400-KIND-TRAIT-MISMATCH');
    expect((await submit(body({ kind: 'urine', trait: 'none' }), 'm-3')).status).toBe(201);
    expect((await submit(body({ kind: 'urine', trait: 'urine-scant' }), 'm-4')).status).toBe(201);
  });

  it('種類/性狀白名單；白名單外 → 400', async () => {
    expect((await submit(body({ kind: 'sweat' }), 'w-1')).status).toBe(400);
    expect((await submit(body({ trait: 'stool-golden' }), 'w-2')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/eliminations')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/eliminations/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列排泄：只回本病人排泄碼（評估種子 obs-A1 非排泄 → 排除）', async () => {
    await submit(body({ kind: 'bowel', trait: 'stool-watery' }), 'l-1');
    await submit(body({ kind: 'urine', trait: 'urine-normal' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('elimination-record');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  // ── 單位排泄看板（跨住民） ──
  it('看板：回全租戶排泄（跨住民）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', kind: 'urine', trait: 'urine-turbid' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/eliminations/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    for (const e of board.body.entries) expect(e.code.coding[0].code).toBe('elimination-record');
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/eliminations/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
