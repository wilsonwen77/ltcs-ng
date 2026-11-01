import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { ASSISTIVE_DEVICE_REGISTRATION_EXT } from '../src/assistive-device-registration/assistive-device-registration.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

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
});
