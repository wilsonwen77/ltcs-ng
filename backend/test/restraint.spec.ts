import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { RESTRAINT_CODE_SYSTEM, RESTRAINT_CONSENT_SYSTEM } from '../src/restraint/restraint.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/Observation.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', restraintType: 'bed-rail', reason: '躁動有跌床風險', familyConsent: true, ...overrides });
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

describe('Restraint（身體約束）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'rs-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/restraints')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立約束：201、專屬碼＋方式(valueString)＋同意(component boolean)＋原因(note)；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: RESTRAINT_CODE_SYSTEM, code: 'physical-restraint' });
    expect(first.body.resource.valueString).toBe('bed-rail');
    expect(first.body.resource.component[0].code.coding[0]).toMatchObject({ system: RESTRAINT_CONSENT_SYSTEM, code: 'family-consent' });
    expect(first.body.resource.component[0].valueBoolean).toBe(true);
    expect(first.body.resource.note[0].text).toContain('躁動有跌床風險');
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('方式白名單；白名單外 → 400；同意必填 boolean、缺/非 boolean → 400；缺原因 → 400', async () => {
    expect((await submit(body({ restraintType: 'vest' }), 'r-ok')).status).toBe(201);
    expect((await submit(body({ restraintType: 'rope' }), 'r-x')).status).toBe(400);
    const { familyConsent: _omit, ...noConsent } = body();
    expect((await submit(noConsent as Record<string, unknown>, 'r-nc')).status).toBe(400);
    expect((await submit(body({ familyConsent: 'yes' }), 'r-cs')).status).toBe(400);
    expect((await submit(body({ reason: '' }), 'r-rn')).status).toBe(400);
  });

  it('familyConsent=false 可記（未同意仍須留痕）', async () => {
    const r = await submit(body({ familyConsent: false }), 'r-f');
    expect(r.status).toBe(201);
    expect(r.body.resource.component[0].valueBoolean).toBe(false);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/restraints')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 Observation.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/Observation.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/Observation.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Observation.r') =>
    request(app.getHttpServer()).get(`/restraints/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列約束：只回本病人約束碼（評估種子 obs-A1 非約束 → 排除）', async () => {
    await submit(body({ restraintType: 'bed-rail' }), 'l-1');
    await submit(body({ restraintType: 'limb' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.code.coding[0].code).toBe('physical-restraint');
      expect(e.subject.reference).toBe('Patient/pat-A1');
    }
  });

  it('deny：列表缺 Observation.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Encounter.r')).status).toBe(403);
  });

  // ── 單位約束看板（跨住民） ──
  it('看板：回全租戶約束（跨住民 pat-A1＋pat-A2）', async () => {
    await submit(body({ patientId: 'pat-A1' }), 'b-1');
    await submit(body({ patientId: 'pat-A2', restraintType: 'vest' }), 'b-2');
    const board = await request(app.getHttpServer()).get('/restraints/board')
      .set({ Authorization: `Bearer ${token('user/Observation.r')}` });
    expect(board.status).toBe(200);
    expect(board.body.total).toBe(2);
    expect(board.body.entries.map((e: { subject: { reference: string } }) => e.subject.reference).sort())
      .toEqual(['Patient/pat-A1', 'Patient/pat-A2']);
  });

  it('看板 deny：patient 層 token → 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Observation.r' } });
    expect((await request(app.getHttpServer()).get('/restraints/board').set({ Authorization: `Bearer ${patientToken}` })).status).toBe(403);
  });
});
