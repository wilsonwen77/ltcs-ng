import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MedicationMasterService } from '../src/medication/medication-master.service';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { NHI_DRUG_CODE_SYSTEM } from '../src/medication/medication.contract';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

const candidate = {
  nhiCode: 'A100000001', nameZh: '有效測試藥', nameEn: 'Active test medicine',
  form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: 'manufacturer',
  atcCode: 'A01AA01', atcLabel: '', highAlert: false, controlled: false,
};

describe('Medication API registration, auth and fail-closed behavior', () => {
  let app: INestApplication;
  const service = {
    isReady: () => true,
    search: jest.fn(() => [candidate]),
    getByCode: jest.fn(() => ({ ...candidate, ingredient: '', licenseNo: '', indication: '', dosage: '', monographPdfUrl: null, cartonPdfUrl: null, appearanceImageUrl: null })),
  };
  const allowed = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Medication.rs' } });
  const wrongScope = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.rs' } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MedicationMasterService).useValue(service).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app?.close());

  it('registers GET /medication/search and returns the DTO allowlist', async () => {
    const response = await request(app.getHttpServer())
      .get('/medication/search')
      .query({ q: '有效', limit: 10 })
      .set({ Authorization: `Bearer ${allowed}` });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([candidate]);
    expect(response.body[0]).not.toHaveProperty('nhiPrice');
  });

  it('denies missing token and wrong SMART scope', async () => {
    expect((await request(app.getHttpServer()).get('/medication/search?q=x')).status).toBe(403);
    const denied = await request(app.getHttpServer()).get('/medication/search?q=x').set({ Authorization: `Bearer ${wrongScope}` });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('LTCS-AUTHZ-010-INSUFFICIENT-SCOPE');
  });

  it('rejects blank query and out-of-range limit', async () => {
    const h = { Authorization: `Bearer ${allowed}` };
    expect((await request(app.getHttpServer()).get('/medication/search?q=%20').set(h)).status).toBe(400);
    expect((await request(app.getHttpServer()).get('/medication/search?q=x&limit=11').set(h)).status).toBe(400);
  });
});

describe('Medication API dependency failure', () => {
  it('returns stable 503 and never mock data when the master is not ready', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MedicationMasterService).useValue({ isReady: () => false, search: jest.fn(), getByCode: jest.fn() }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    const token = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Medication.rs' } });
    const response = await request(app.getHttpServer())
      .get('/medication/search')
      .query({ q: '有效' })
      .set({ Authorization: `Bearer ${token}` });
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('LTCS-MED-503-MASTER-UNAVAILABLE');
    expect(response.body).not.toHaveProperty('data');
    await app.close();
  });
});

describe('FHIR medication write guard', () => {
  const token = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationStatement.c' } });
  const body = (system: string, code: string) => ({
    resourceType: 'MedicationStatement',
    status: 'active',
    subject: { reference: 'Patient/pat-A1' },
    medicationCodeableConcept: { coding: [{ system, code, display: '測試藥' }] },
  });

  async function makeApp(master: Record<string, unknown>) {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(new FakeFhirStore(false, []))
      .overrideProvider(MedicationMasterService).useValue(master).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    return app;
  }

  it('accepts only a code that exists in the effective local master', async () => {
    const app = await makeApp({ isReady: () => true, getByCode: (code: string) => code === 'VALID' ? candidate : undefined });
    const ok = await request(app.getHttpServer()).post('/fhir/MedicationStatement').set({ Authorization: `Bearer ${token}` }).send(body(NHI_DRUG_CODE_SYSTEM, 'VALID'));
    expect(ok.status).toBe(201);
    const bad = await request(app.getHttpServer()).post('/fhir/MedicationStatement').set({ Authorization: `Bearer ${token}` }).send(body(NHI_DRUG_CODE_SYSTEM, 'FAKE'));
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    await app.close();
  });

  it('rejects legacy NHI namespaces and fails closed when the master is unavailable', async () => {
    const app = await makeApp({ isReady: () => false, getByCode: jest.fn() });
    const legacy = await request(app.getHttpServer()).post('/fhir/MedicationStatement').set({ Authorization: `Bearer ${token}` }).send(body('https://nhi.gov.tw/CodeSystem/DrugCode', 'VALID'));
    expect(legacy.status).toBe(400);
    expect(legacy.body.code).toBe('LTCS-MED-400-NHI-SYSTEM-MISMATCH');
    const unavailable = await request(app.getHttpServer()).post('/fhir/MedicationStatement').set({ Authorization: `Bearer ${token}` }).send(body(NHI_DRUG_CODE_SYSTEM, 'VALID'));
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe('LTCS-MED-503-MASTER-UNAVAILABLE');
    await app.close();
  });

  it('also rejects a fake NHI code nested in a transaction Bundle', async () => {
    const bundleToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Bundle.c' } });
    const app = await makeApp({ isReady: () => true, getByCode: jest.fn(() => undefined) });
    const response = await request(app.getHttpServer()).post('/fhir/Bundle').set({ Authorization: `Bearer ${bundleToken}` }).send({
      resourceType: 'Bundle', type: 'transaction',
      entry: [{ resource: body(NHI_DRUG_CODE_SYSTEM, 'FAKE'), request: { method: 'POST', url: 'MedicationStatement' } }],
    });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    await app.close();
  });

  it('rejects a fake NHI code in MedicationDispense without relying on a resource allowlist', async () => {
    const dispenseToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/MedicationDispense.c' } });
    const app = await makeApp({ isReady: () => true, getByCode: jest.fn(() => undefined) });
    const response = await request(app.getHttpServer()).post('/fhir/MedicationDispense')
      .set({ Authorization: `Bearer ${dispenseToken}` })
      .send({
        resourceType: 'MedicationDispense', status: 'completed',
        subject: { reference: 'Patient/pat-A1' },
        medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: 'FAKE' }] },
      });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    await app.close();
  });

  it('rejects a fake NHI code claimed through an Identifier value', async () => {
    const app = await makeApp({ isReady: () => true, getByCode: jest.fn(() => undefined) });
    const medicationToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Medication.c' } });
    const response = await request(app.getHttpServer()).post('/fhir/Medication')
      .set({ Authorization: `Bearer ${medicationToken}` })
      .send({
        resourceType: 'Medication', status: 'active',
        identifier: [{ system: NHI_DRUG_CODE_SYSTEM, value: 'FAKE' }],
        code: { text: '未知藥品' },
      });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    await app.close();
  });

  it('allows a ValueSet system-only include but validates explicitly listed concepts', async () => {
    const valueSetToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/ValueSet.c' } });
    const master = { isReady: () => true, getByCode: jest.fn(() => undefined) };
    const app = await makeApp(master);
    const base = {
      resourceType: 'ValueSet', status: 'active',
      url: 'https://fhir.ltcs-ng.tw/ValueSet/test-medication-codes',
    };
    const allCodes = await request(app.getHttpServer()).post('/fhir/ValueSet')
      .set({ Authorization: `Bearer ${valueSetToken}` })
      .send({ ...base, compose: { include: [{ system: NHI_DRUG_CODE_SYSTEM }] } });
    expect(allCodes.status).toBe(201);
    expect(master.getByCode).not.toHaveBeenCalled();

    const fakeConcept = await request(app.getHttpServer()).post('/fhir/ValueSet')
      .set({ Authorization: `Bearer ${valueSetToken}` })
      .send({ ...base, compose: { include: [{ system: NHI_DRUG_CODE_SYSTEM, concept: [{ code: 'FAKE' }] }] } });
    expect(fakeConcept.status).toBe(400);
    expect(fakeConcept.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    await app.close();
  });

  it('rejects attempts to redefine the reserved NHI CodeSystem through the generic FHIR route', async () => {
    const codeSystemToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/CodeSystem.c' } });
    const app = await makeApp({ isReady: () => true, getByCode: jest.fn(() => undefined) });
    const response = await request(app.getHttpServer()).post('/fhir/CodeSystem')
      .set({ Authorization: `Bearer ${codeSystemToken}` })
      .send({
        resourceType: 'CodeSystem', status: 'active', content: 'complete',
        url: NHI_DRUG_CODE_SYSTEM, concept: [{ code: 'FAKE', display: '偽造藥品' }],
      });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-NHI-CODESYSTEM-RESERVED');
    await app.close();
  });

  it('rejects a reserved-id CodeSystem even when url is changed or omitted (id-shadow bypass)', async () => {
    // Codex 整合退修 Major #1：原本只按 canonical url 擋；換/省略 url、只靠固定 id 覆寫可繞過。
    // 現改為「固定 id 或 canonical 任一命中即拒」。
    const codeSystemToken = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/CodeSystem.c' } });
    const app = await makeApp({ isReady: () => true, getByCode: jest.fn(() => undefined) });
    const response = await request(app.getHttpServer()).post('/fhir/CodeSystem')
      .set({ Authorization: `Bearer ${codeSystemToken}` })
      .send({
        resourceType: 'CodeSystem', id: 'ltcs-NHIDrugCode', status: 'active', content: 'complete',
        url: 'https://evil.invalid/CodeSystem/x', concept: [{ code: 'FAKE', display: '偽造藥品' }],
      });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-NHI-CODESYSTEM-RESERVED');
    await app.close();
  });
});
