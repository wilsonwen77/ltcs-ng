import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { ASSISTIVE_DEVICE_REGISTRATION_EXT, ASSISTIVE_DEVICE_REGISTRATION_CODE, ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM } from '../src/assistive-device-registration/assistive-device-registration.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

const scope = 'user/Patient.r user/Basic.cr';
const token = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const body = (extra: Record<string, unknown> = {}) => ({ patientId: 'pat-A1', deviceType: 'wheelchair', applicationStatus: 'requested', assetId: 'asset-1', ...extra });

describe('Assistive device registration skeleton', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
    app = ref.createNestApplication(); await app.init();
  });
  afterEach(async () => app?.close());
  const submit = (payload = body(), key = 'adr-1') => request(app.getHttpServer()).post('/assistive-device-registrations').set({ Authorization: `Bearer ${token()}`, 'Idempotency-Key': key }).send(payload);

  it('建立登記：病人、狀態、資產與租戶綁定；同 key 重放', async () => {
    const first = await submit(); const replay = await submit();
    expect(first.status).toBe(201); expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource.subject.reference).toBe('Patient/pat-A1');
    expect(first.body.resource.extension).toEqual(expect.arrayContaining([
      { url: ASSISTIVE_DEVICE_REGISTRATION_EXT.deviceType, valueCode: 'wheelchair' },
      { url: ASSISTIVE_DEVICE_REGISTRATION_EXT.applicationStatus, valueCode: 'requested' },
      { url: ASSISTIVE_DEVICE_REGISTRATION_EXT.assetId, valueString: 'asset-1' },
    ]));
  });
  it('白名單與狀態硬擋；同 key 不同內容回 409', async () => {
    expect((await submit(body({ deviceType: 'jetpack' }), 'bad-device')).status).toBe(400);
    expect((await submit(body({ applicationStatus: 'paid' }), 'bad-status')).status).toBe(400);
    await submit(); expect((await submit(body({ assetId: 'asset-2' }))).status).toBe(409);
  });
  it('缺 idempotency 或 patient scope 越界拒絕', async () => {
    expect((await request(app.getHttpServer()).post('/assistive-device-registrations').set({ Authorization: `Bearer ${token()}` }).send(body())).status).toBe(400);
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Basic.cr' } });
    expect((await request(app.getHttpServer()).post('/assistive-device-registrations').set({ Authorization: `Bearer ${patientToken}`, 'Idempotency-Key': 'patient-other' }).send(body({ patientId: 'pat-B1' }))).status).toBe(403);
  });

  // ---- 讀取/清單（落版門檻：原本只能寫不能讀）----
  const list = (patientId: string, tok = token()) =>
    request(app.getHttpServer()).get(`/assistive-device-registrations/active?patientId=${patientId}`).set({ Authorization: `Bearer ${tok}` });

  it('列已登錄輔具：初始 0；登錄後回本病人本租戶的登錄', async () => {
    const empty = await list('pat-A1');
    expect(empty.status).toBe(200);
    expect(empty.body.total).toBe(0);
    await submit(body({ assetId: 'asset-1' }), 'adr-l1');
    await submit(body({ assetId: 'asset-2' }), 'adr-l2');
    const r = await list('pat-A1');
    expect(r.status).toBe(200);
    expect(r.body.patientId).toBe('pat-A1');
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) expect(e.subject.reference).toBe('Patient/pat-A1');
  });

  it('列輔具 patient 層：列自己→200；列他病人→403 CROSS-PATIENT', async () => {
    await submit(body(), 'adr-ps');
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Basic.cr' } });
    expect((await list('pat-A1', patientToken)).status).toBe(200);
    const other = await list('pat-B1', patientToken);
    expect(other.status).toBe(403);
    expect(JSON.stringify(other.body)).toContain('CROSS-PATIENT');
  });

  it('列輔具缺 scope → 403', async () => {
    const roTok = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.r' } }); // 缺 Basic.r
    expect((await list('pat-A1', roTok)).status).toBe(403);
  });

  // ── 🔴 跨病人防禦縱深（Codex M2 複驗後補）：同租戶另一病人的輔具登錄不得混入本病人清單。
  //   照顧者單元測試早有同款隔離（caregiver-support.spec.ts），輔具原本缺此常駐回歸——移除 listActive
  //   的逐筆 subject 比對即轉紅。確定性、免真 HAPI。
  it('列輔具逐筆隔離：同租戶 pat-A2 的登錄不得出現在 pat-A1 清單', async () => {
    const adrA2: FhirResource = {
      resourceType: 'Basic', id: 'adr-a2',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' },
      code: { coding: [{ system: ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM, code: ASSISTIVE_DEVICE_REGISTRATION_CODE }] },
      subject: { reference: 'Patient/pat-A2' },
    } as FhirResource;
    const store2 = new FakeFhirStore(false, [...SEED, adrA2]);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(store2).compile();
    const lApp = ref.createNestApplication(); await lApp.init();
    try {
      const r = await request(lApp.getHttpServer()).get('/assistive-device-registrations/active?patientId=pat-A1').set({ Authorization: `Bearer ${token()}` });
      expect(r.status).toBe(200);
      expect(r.body.total).toBe(0);
      expect(r.body.entries).toEqual([]);
    } finally { await lApp.close(); }
  });

  it('列輔具租戶隔離：leaky 下游含 B 租戶登錄 Basic → 403 CROSS-TENANT', async () => {
    const bReg: FhirResource = {
      resourceType: 'Basic', id: 'adr-b',
      meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }], versionId: '1' },
      code: { coding: [{ system: ASSISTIVE_DEVICE_REGISTRATION_CODE_SYSTEM, code: ASSISTIVE_DEVICE_REGISTRATION_CODE }] },
      subject: { reference: 'Patient/pat-B1' },
    } as FhirResource;
    const leakyStore = new FakeFhirStore(true, [...SEED, bReg]);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(leakyStore).compile();
    const lApp = ref.createNestApplication(); await lApp.init();
    const r = await request(lApp.getHttpServer()).get('/assistive-device-registrations/active?patientId=pat-A1').set({ Authorization: `Bearer ${token()}` });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    await lApp.close();
  });
});
