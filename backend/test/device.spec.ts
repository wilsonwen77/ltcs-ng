import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { DEVICE_TYPE_SYSTEM, DEVICE_USE_IDEMPOTENCY_SYSTEM } from '../src/device/device.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

const token = (scope = 'user/Patient.r user/DeviceUseStatement.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) => ({ patientId: 'pat-A1', deviceType: 'wheelchair', ...overrides });

describe('Device（輔具使用）endpoint', () => {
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

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'dv-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/device-uses')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立輔具：201、device.concept 類別＋status active；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('DeviceUseStatement');
    expect(first.body.resource.status).toBe('active');
    expect(first.body.resource.device.concept.coding[0]).toMatchObject({ system: DEVICE_TYPE_SYSTEM, code: 'wheelchair' });
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('🔴 冪等衝突：同 key 換 deviceType → 409（同鍵不同內容，不得靜默回原 200）', async () => {
    const first = await submit(body({ deviceType: 'wheelchair' }), 'dv-conf');
    expect(first.status).toBe(201);
    const conflict = await submit(body({ deviceType: 'walker' }), 'dv-conf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-DEVICE-409-IDEMPOTENCY-CONFLICT');
  });

  it('🔴 M2 fail-closed：命中無指紋既有筆 → 409 NO-FINGERPRINT（不得靜默回 200）', async () => {
    const noFp = {
      resourceType: 'DeviceUseStatement', id: 'dev-nofp',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' },
      identifier: [{ system: DEVICE_USE_IDEMPOTENCY_SYSTEM, value: 'nofp-1' }],
      status: 'active', subject: { reference: 'Patient/pat-A1' },
      device: { concept: { coding: [{ system: DEVICE_TYPE_SYSTEM, code: 'wheelchair' }] } },
    };
    const s = new FakeFhirStore(false, [...SEED, noFp as never]);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s).compile();
    const localApp = ref.createNestApplication(); await localApp.init();
    try {
      const r = await request(localApp.getHttpServer()).post('/device-uses')
        .set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': 'nofp-1' })
        .send(body({ deviceType: 'wheelchair' }));
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('LTCS-DEVICE-409-IDEMPOTENCY-NO-FINGERPRINT');
    } finally { await localApp.close(); }
  });

  it('類別白名單全可建；白名單外 → 400', async () => {
    for (const d of ['walker', 'cane', 'hearing-aid', 'dentures', 'glasses', 'oxygen', 'nasogastric-tube', 'urinary-catheter']) {
      expect((await submit(body({ deviceType: d }), `d-${d}`)).status).toBe(201);
    }
    expect((await submit(body({ deviceType: 'jetpack' }), 'd-x')).status).toBe(400);
  });

  it('缺 Idempotency-Key → 400；非法 patientId → 400', async () => {
    const noKey = await request(app.getHttpServer()).post('/device-uses')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await submit(body({ patientId: '../x' }), 'p-1')).status).toBe(400);
  });

  it('deny：缺 DeviceUseStatement.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/Patient.r user/DeviceUseStatement.r')).status).toBe(403);
    expect((await submit(body(), 'dn-2', 'user/Patient.r user/DeviceUseStatement.c')).status).toBe(403);
  });

  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/DeviceUseStatement.r') =>
    request(app.getHttpServer()).get(`/device-uses/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}` });

  it('列輔具：只回本病人 active DeviceUseStatement', async () => {
    await submit(body({ deviceType: 'wheelchair' }), 'l-1');
    await submit(body({ deviceType: 'dentures' }), 'l-2');
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.subject.reference).toBe('Patient/pat-A1');
  });

  it('deny：列表缺 DeviceUseStatement.r → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r user/Observation.r')).status).toBe(403);
  });
});
