import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';
import { MedicationMasterService } from '../src/medication/medication-master.service';
import { PharmacistWorkbenchController } from '../src/pharmacist-workbench/pharmacist-workbench.controller';
import { previewPharmacistCsv } from '../src/pharmacist-workbench/pharmacist-csv.contract';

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

  it('accepts a drug code only when the server medication master resolves it', async () => {
    const master = new MedicationMasterService();
    master.indexConcepts([{ nhiCode: 'A000000001', nameZh: '測試藥', nameEn: 'Test', ingredient: '', strengthValue: '', strengthUnit: '', compound: '', nhiPrice: '', validFrom: '1150101', validTo: '1161231', vendor: '', manufacturer: '', doseForm: '', drugClass: '', classGroup: '', atc: '', payRuleChapter: '', payRulePdfUrl: '', fdaLink: '', fdaLicId: '', priceHistoryRows: 1 }]);
    expect(master.isReady()).toBe(true);
    expect(master.getByCode('A000000001')).toBeDefined();
    await app.close();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, SEED))
      .overrideProvider(MedicationMasterService).useValue(master)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    master.indexConcepts([{ nhiCode: 'A000000001', nameZh: '測試藥', nameEn: 'Test', ingredient: '', strengthValue: '', strengthUnit: '', compound: '', nhiPrice: '', validFrom: '1150101', validTo: '1161231', vendor: '', manufacturer: '', doseForm: '', drugClass: '', classGroup: '', atc: '', payRuleChapter: '', payRulePdfUrl: '', fdaLink: '', fdaLicId: '', priceHistoryRows: 1 }]);
    const controllerMedication = (app.get(PharmacistWorkbenchController) as unknown as { medication: MedicationMasterService }).medication;
    expect(controllerMedication).toBe(master);
    expect(controllerMedication.isReady()).toBe(true);
    expect(controllerMedication.getByCode('A000000001')).toBeDefined();
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ csv: 'patientId,documentType,drugCode,status,recordedAt\npat-A1,藥袋,A000000001,pending,2026-11-01' });
    expect(response.status).toBe(201);
    expect(response.body.errors).toEqual([]);
    expect(response.body.rows[0].drugCode).toBe('A000000001');
  });

  it('fail-closed rejects PII and any drug code without a server registry', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationStatement.r' } })}`)
      .send({ csv: 'patientId,name,drugCode\npat-A1,王小明,FAKE-001' });
    expect(response.status).toBe(201);
    expect(response.body.rows).toEqual([]);
    expect(response.body.errors).toEqual(expect.arrayContaining(['forbidden header: name', 'row 2: unknown drugCode']));
  });

  it('fails closed when the server drug registry is unavailable', () => {
    const result = previewPharmacistCsv('patientId,documentType,drugCode\npat-A1,藥袋,A000000001');
    expect(result.rows).toEqual([]);
    expect(result.errors).toContain('row 2: drugCode registry unavailable');
  });

  it('registers only a short-lived local OCR handle and blocks cloud/FHIR side effects', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/intake/register')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ documentType: '處方箋', source: { kind: 'local-file', handle: 'a'.repeat(64), mimeType: 'image/jpeg', bytes: 1024, expiresAt } });
    expect(response.status).toBe(201);
    expect(response.body.status).toBe('needs-review');
    expect(response.body.externalProvider).toBe('blocked');
    expect(response.body.fhirWrite).toBe('blocked-until-pharmacist-confirmation');
    expect(response.body.source.path).toBeUndefined();
  });

  it('rejects paths, PII payloads, invalid handles and patient scopes for paper intake', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const denied = await request(app.getHttpServer())
      .post('/pharmacy-workbench/intake/register')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.r' } })}`)
      .send({ documentType: '藥袋', patientName: '王小明', source: { kind: 'local-file', handle: '../etc/passwd', path: 'C:\\secret.jpg', mimeType: 'image/jpeg', bytes: 1024, expiresAt } });
    expect(denied.status).toBe(403);
    const invalid = await request(app.getHttpServer())
      .post('/pharmacy-workbench/intake/register')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ documentType: '藥袋', source: { kind: 'local-file', handle: 'bad', mimeType: 'image/jpeg', bytes: 1024, expiresAt } });
    expect(invalid.status).toBe(400);
  });

  it('accepts only sanitized OCR status and keeps FHIR blocked until review', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/intake/ocr-status')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ jobId: 'job-1', state: 'needs-review', sourceHandle: 'a'.repeat(64), textHandle: 'b'.repeat(64), reviewRequired: true, text: '敏感原文不應出現' });
    expect(response.status).toBe(400);
    const accepted = await request(app.getHttpServer())
      .post('/pharmacy-workbench/intake/ocr-status')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`)
      .send({ jobId: 'job-1', state: 'needs-review', sourceHandle: 'a'.repeat(64), textHandle: 'b'.repeat(64), reviewRequired: true });
    expect(accepted.status).toBe(201);
    expect(accepted.body.fhirWrite).toBe('blocked-until-pharmacist-confirmation');
    const queried = await request(app.getHttpServer())
      .get('/pharmacy-workbench/intake/ocr-status?jobId=job-1')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationRequest.r' } })}`);
    expect(queried.status).toBe(200);
    expect(queried.body).toMatchObject({ tenant: TENANT_A, jobId: 'job-1', state: 'needs-review', reviewRequired: true, fhirWrite: 'blocked-until-pharmacist-confirmation' });
  });

  it('denies patient-level tokens because CSV is institution scoped', async () => {
    const response = await request(app.getHttpServer())
      .post('/pharmacy-workbench/csv/preview')
      .set('Authorization', `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/MedicationRequest.r' } })}`)
      .send({ csv: 'patientId,documentType,drugCode,status,recordedAt\npat-A1,藥袋,,pending,2026-11-01' });
    expect(response.status).toBe(403);
  });
});
