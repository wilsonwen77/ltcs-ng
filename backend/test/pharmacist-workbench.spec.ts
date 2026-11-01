import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

describe('Pharmacist workbench CSV preview', () => {
  let app: INestApplication;
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, SEED)).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterEach(async () => app?.close());

  it('institution medication read scope returns safe preview without FHIR write', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ csv: 'patientId,documentType,drugCode,status,recordedAt\npat-A1,藥袋,,pending,2026-11-01' });
    expect(response.status).toBe(201);
    expect(response.body.errors).toEqual([]);
    expect(response.body.rows).toHaveLength(1);
  });

  it('fail-closed rejects PII and any drug code without a server registry', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationStatement.r' } })}`)
      .send({ csv: 'patientId,name,drugCode\npat-A1,王小明,FAKE-001' });
    expect(response.status).toBe(201);
    expect(response.body.rows).toEqual([]);
    expect(response.body.errors).toEqual(expect.arrayContaining(['forbidden header: name', 'row 2: drugCode registry unavailable']));
  });

  it('denies patient-level tokens because CSV is institution scoped', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.r' } })}`)
      .send({ csv: 'patientId,documentType,drugCode,status,recordedAt\npat-A1,藥袋,,pending,2026-11-01' });
    expect(response.status).toBe(403);
  });
});
