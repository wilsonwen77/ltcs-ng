import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { SERVICE_ACTIVITY_SYSTEM } from '../src/service-record/service-record.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const body = (overrides: Record<string, unknown> = {}) => ({
  patientId: 'pat-A1', activity: 'bathing', ...overrides,
});
const token = (scope = 'user/Patient.r user/Procedure.cr') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('ServiceRecord（服務紀錄）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 's-1', scope?: string) =>
    request(app.getHttpServer()).post('/service-records')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey }).send(payload);

  it('建立服務紀錄：201、Procedure completed＋活動碼；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource).toMatchObject({
      resourceType: 'Procedure', status: 'completed', subject: { reference: 'Patient/pat-A1' },
    });
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: SERVICE_ACTIVITY_SYSTEM, code: 'bathing' });
    expect(typeof first.body.resource.performedDateTime).toBe('string');
  });

  it('活動白名單外 → 400 硬擋；同活動不同 key 可重複（翻身多次）', async () => {
    expect((await submit(body({ activity: 'unknown-activity' }), 'a-x')).status).toBe(400);
    const r1 = await submit(body({ activity: 'repositioning' }), 'rep-1');
    const r2 = await submit(body({ activity: 'repositioning' }), 'rep-2');
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body.resource.id).not.toBe(r1.body.resource.id);
  });

  it('選填 performer／note 映射；非法 performerId → 400；非法 performedDateTime → 400', async () => {
    const r = await submit(body({ performerId: 'prac-1', note: '協助完成', performedDateTime: '2026-10-28T10:00:00Z' }), 'pf-1');
    expect(r.status).toBe(201);
    expect(r.body.resource.performer[0].actor.reference).toBe('Practitioner/prac-1');
    expect(r.body.resource.note[0].text).toBe('協助完成');
    expect((await submit(body({ performerId: '../x' }), 'pf-2')).status).toBe(400);
    expect((await submit(body({ performedDateTime: 'not-a-date' }), 'pf-3')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400', async () => {
    const r = await request(app.getHttpServer()).post('/service-records')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(r.status).toBe(400);
  });

  it('客戶端夾帶 status/subject 被伺服器覆蓋', async () => {
    const injected = await submit(body({ status: 'entered-in-error', subject: { reference: 'Patient/pat-B1' } }), 'inj-1');
    expect(injected.status).toBe(201);
    expect(injected.body.resource.status).toBe('completed');
    expect(injected.body.resource.subject.reference).toBe('Patient/pat-A1');
  });

  it('deny：缺少/跨租戶 patient → 403，且無任何 Procedure 落地', async () => {
    const r = await submit(body({ patientId: 'pat-B1' }));
    expect(r.status).toBe(403);
    const found = await store.search(TENANT_A, 'Procedure', { status: 'completed' });
    expect(found.total).toBe(0);
  });

  it('readback 不符病人 → fail-closed 403', async () => {
    const originalRead = store.read.bind(store);
    jest.spyOn(store, 'read').mockImplementation(async (p, rt, id) => {
      const r = await originalRead(p, rt, id);
      if (rt !== 'Procedure') return r;
      return { ...r, subject: { reference: 'Patient/pat-B1' } };
    });
    expect((await submit()).status).toBe(403);
  });

  it('deny：缺 Procedure.c 或 .r 或 Patient.r → 403', async () => {
    expect((await submit(body(), 'd-1', 'user/Patient.r user/Procedure.r')).status).toBe(403);
    expect((await submit(body(), 'd-2', 'user/Patient.r user/Procedure.c')).status).toBe(403);
    expect((await submit(body(), 'd-3', 'user/Procedure.cr')).status).toBe(403);
  });

  it('patient-scope 不可為他病人建', async () => {
    const scoped = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.r patient/Procedure.cr' } });
    const own = await request(app.getHttpServer()).post('/service-records')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': 'o1' }).send(body({ patientId: 'pat-A1' }));
    expect(own.status).toBe(201);
    const other = await request(app.getHttpServer()).post('/service-records')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': 'o2' }).send(body({ patientId: 'pat-B1' }));
    expect(other.status).toBe(403);
  });

  // ── 列個案服務紀錄 ──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/Procedure.r') =>
    request(app.getHttpServer()).get(`/service-records/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列個案服務紀錄：回本病人 completed Procedure', async () => {
    await submit(body({ activity: 'feeding' }), 'l-1');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].resourceType).toBe('Procedure');
  });

  it('列表可依活動白名單過濾，且未知活動硬擋', async () => {
    await submit(body({ activity: 'feeding' }), 'filter-1');
    await submit(body({ activity: 'bathing' }), 'filter-2');
    const filtered = await list('pat-A1');
    expect(filtered.body.total).toBe(2);
    const onlyFeeding = await request(app.getHttpServer())
      .get('/service-records/active?patientId=pat-A1&activity=feeding')
      .set({ Authorization: `Bearer ${token()}` });
    expect(onlyFeeding.status).toBe(200);
    expect(onlyFeeding.body.total).toBe(1);
    expect(onlyFeeding.body.entries[0].code.coding[0].code).toBe('feeding');
    expect((await request(app.getHttpServer())
      .get('/service-records/active?patientId=pat-A1&activity=unknown-activity')
      .set({ Authorization: `Bearer ${token()}` })).status).toBe(400);
  });

  it('deny：列表缺 Procedure.r → 403；非法 patientId → 400', async () => {
    expect((await list('pat-A1', 'user/Patient.r')).status).toBe(403);
    expect((await list('../pat-A1')).status).toBe(400);
  });
});
