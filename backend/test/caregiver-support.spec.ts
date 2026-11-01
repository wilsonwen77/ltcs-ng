import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CAREGIVER_SUPPORT_CODE_SYSTEM } from '../src/caregiver-support/caregiver-support.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

describe('Caregiver support record skeleton', () => {
  let app: INestApplication;
  beforeEach(async () => {
    const store = new FakeFhirStore(false, [...SEED, { resourceType: 'RelatedPerson', id: 'rp-A1', patient: { reference: 'Patient/pat-A1' }, meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } } as any]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
    app = moduleRef.createNestApplication(); await app.init();
  });
  afterEach(async () => app?.close());
  const auth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.r user/RelatedPerson.r user/Observation.cr' } })}`;
  const submit = (body: Record<string, unknown> = {}, key = 'cs-1') => request(app.getHttpServer()).post('/caregiver-supports').set({ Authorization: auth, 'Idempotency-Key': key }).send({ patientId: 'pat-A1', relatedPersonId: 'rp-A1', supportType: 'skills-training', ...body });
  it('建立照顧者支持記錄並可冪等重放', async () => {
    const first = await submit(); const replay = await submit();
    expect(first.status).toBe(201); expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.valueCodeableConcept.coding[0]).toMatchObject({ system: CAREGIVER_SUPPORT_CODE_SYSTEM, code: 'skills-training' });
    expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
  });
  it('白名單與病人綁定失敗會拒絕', async () => {
    expect((await submit({ supportType: 'payment-calculation' }, 'cs-x')).status).toBe(400);
    expect((await submit({ relatedPersonId: 'rp-missing' }, 'cs-y')).status).toBe(403);
  });
  it('列表只回本病人的照顧者支持專屬碼', async () => {
    await submit({}, 'cs-l1'); const r = await request(app.getHttpServer()).get('/caregiver-supports/active?patientId=pat-A1').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].code.coding[0].code).toBe('caregiver-support-record');
  });
});
