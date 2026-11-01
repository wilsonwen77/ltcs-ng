import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { MedicationMasterService } from '../src/medication/medication-master.service';
import { NHI_DRUG_CODE_SYSTEM } from '../src/medication/medication.contract';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const candidate = {
  nhiCode: 'A100000001', nameZh: '有效測試藥', nameEn: 'Active test medicine',
  form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: 'manufacturer',
  atcCode: '', atcLabel: '', highAlert: null, controlled: false,
};
const candidateB = { ...candidate, nhiCode: 'B200000002', nameZh: '第二測試藥' };
const ATTEMPT_A = '123e4567-e89b-42d3-a456-426614174000';
const ATTEMPT_B = '123e4567-e89b-42d3-a456-426614174001';

const body = (patientId = 'pat-A1', code = candidate.nhiCode) => ({
  patientId,
  nhiCode: code,
});

const token = (scope = 'user/Patient.r user/MedicationStatement.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('MedicationStatement conditional create endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .overrideProvider(MedicationMasterService).useValue({
        isReady: () => true,
        getByCode: (code: string) => code === candidate.nhiCode ? candidate : code === candidateB.nhiCode ? candidateB : undefined,
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (
    payload: Record<string, unknown> = body(),
    scope?: string,
    attemptKey: string | null = ATTEMPT_A,
  ) => {
    const pending = request(app.getHttpServer())
      .post('/medication/statements')
      .set({ Authorization: `Bearer ${token(scope)}` });
    if (attemptKey !== null) pending.set('Idempotency-Key', attemptKey);
    return pending.send(payload);
  };

  it('requires a UUID v4 Idempotency-Key and rejects malformed keys', async () => {
    const missing = await submit(body(), undefined, null);
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('LTCS-MED-400-IDEMPOTENCY-KEY');

    for (const invalid of ['not-a-uuid', '123e4567-e89b-12d3-a456-426614174000', '123e4567-e89b-42d3-c456-426614174000']) {
      const response = await submit(body(), undefined, invalid);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('LTCS-MED-400-IDEMPOTENCY-KEY');
    }
  });

  it('creates once and returns the same resource on replay across independent requests', async () => {
    const readSpy = jest.spyOn(store, 'read');
    const first = await submit();
    const replay = await submit();

    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource).toMatchObject({
      resourceType: 'MedicationStatement',
      status: 'active',
      subject: { reference: 'Patient/pat-A1' },
      meta: { profile: ['https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationStatement'] },
      medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: candidate.nhiCode }] },
    });
    const found = await store.search(TENANT_A, 'MedicationStatement', { status: 'active' });
    expect(found.total).toBe(1);
    expect(readSpy).toHaveBeenCalledWith(TENANT_A, 'MedicationStatement', first.body.resource.id);
  });

  it('parses the frontend application/json command media type through the real Nest HTTP adapter', async () => {
    const response = await request(app.getHttpServer())
      .post('/medication/statements')
      .set({
        Authorization: `Bearer ${token()}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': ATTEMPT_A,
      })
      .send(JSON.stringify(body()));
    expect(response.status).toBe(201);
    expect(response.body.resource.subject.reference).toBe('Patient/pat-A1');
  });

  it.each([
    ['resource type', (resource: any) => ({ ...resource, resourceType: 'Observation' })],
    ['patient', (resource: any) => ({ ...resource, subject: { reference: 'Patient/pat-B1' } })],
    ['tenant', (resource: any) => ({ ...resource, meta: { ...resource.meta, security: [{ system: 'x', code: 'tenant-B' }] } })],
    ['attempt identifier', (resource: any) => ({ ...resource, identifier: [] })],
    ['ambiguous attempt identifier', (resource: any) => ({
      ...resource,
      identifier: [...(resource.identifier ?? []), { system: resource.identifier?.[0]?.system, value: ATTEMPT_B }],
    })],
    ['medication code', (resource: any) => ({
      ...resource,
      medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: candidateB.nhiCode }] },
    })],
    ['ambiguous medication code', (resource: any) => ({
      ...resource,
      medicationCodeableConcept: {
        coding: [
          ...(resource.medicationCodeableConcept?.coding ?? []),
          { system: NHI_DRUG_CODE_SYSTEM, code: candidateB.nhiCode },
        ],
      },
    })],
  ])('returns 503 when persisted readback has a mismatched %s', async (_label, mutate) => {
    const originalRead = store.read.bind(store);
    jest.spyOn(store, 'read').mockImplementation(async (partition, resourceType, id) => {
      const resource = await originalRead(partition, resourceType, id);
      if (resourceType !== 'MedicationStatement') return resource;
      return mutate(resource);
    });

    const response = await submit();
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('LTCS-MED-503-READBACK-MISMATCH');
  });

  it('concurrent identical submissions converge to one active resource', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => submit()));
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(7);
    expect(new Set(responses.map((response) => response.body.resource.id)).size).toBe(1);
    const found = await store.search(TENANT_A, 'MedicationStatement', { status: 'active' });
    expect(found.total).toBe(1);
  });

  it('creates a distinct statement for a new attempt key even when patient and medication are unchanged', async () => {
    const first = await submit(body(), undefined, ATTEMPT_A);
    const nextEvent = await submit(body(), undefined, ATTEMPT_B);
    expect(first.status).toBe(201);
    expect(nextEvent.status).toBe(201);
    expect(nextEvent.body.resource.id).not.toBe(first.body.resource.id);
  });

  it('returns 409 when the same attempt key is reused with different payload', async () => {
    expect((await submit(body('pat-A1', candidate.nhiCode), undefined, ATTEMPT_A)).status).toBe(201);
    const conflict = await submit(body('pat-A1', candidateB.nhiCode), undefined, ATTEMPT_A);
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-MED-409-IDEMPOTENCY-CONFLICT');
  });

  it('uses the opaque attempt identifier plus patient and tenant in the atomic condition', async () => {
    const response = await submit();
    expect(response.status).toBe(201);
    const identifiers = response.body.resource.identifier as Array<{ system?: string; value?: string }>;
    const dedupe = identifiers.find((identifier) => identifier.system?.includes('medication-statement-attempt'));
    expect(dedupe?.value).toBe(ATTEMPT_A);
    expect(store.lastConditionalCreate?.ifNoneExist).toContain('identifier=');
    expect(store.lastConditionalCreate?.ifNoneExist).toContain('subject=Patient%2Fpat-A1');
    expect(store.lastConditionalCreate?.ifNoneExist).toContain('_security=');
  });

  it('denies missing create scope, MedicationStatement read scope and Patient read scope', async () => {
    expect((await submit(body(), 'user/Patient.r user/MedicationStatement.r')).status).toBe(403);
    expect((await submit(body(), 'user/Patient.r user/MedicationStatement.c')).status).toBe(403);
    expect((await submit(body(), 'user/MedicationStatement.c')).status).toBe(403);
  });

  it('does not let a create-only token replay and read an existing statement', async () => {
    expect((await submit()).status).toBe(201);
    const replay = await submit(body(), 'user/Patient.r user/MedicationStatement.c');
    expect(replay.status).toBe(403);
    expect(replay.body.code).toBeDefined();
  });

  it('denies a missing/cross-tenant patient before any MedicationStatement lands', async () => {
    const response = await submit(body('pat-B1'));
    expect(response.status).toBe(403);
    const found = await store.search(TENANT_A, 'MedicationStatement', { status: 'active' });
    expect(found.total).toBe(0);
  });

  it('denies fake code and malformed patient id', async () => {
    const fake = await submit(body('pat-A1', 'FAKE'));
    expect(fake.status).toBe(400);
    expect(fake.body.code).toBe('LTCS-MED-400-UNKNOWN-NHI-CODE');
    expect((await submit(body('../pat-A1'))).status).toBe(400);
  });

  it.each([
    ['subject', { subject: { reference: 'Patient/pat-B1' } }],
    ['identifier', { identifier: [{ system: 'https://evil.example/id', value: 'x' }] }],
    ['meta', { meta: { security: [{ system: 'x', code: 'tenant-B' }] } }],
    ['FHIR coding', { medicationCodeableConcept: { coding: [{ system: 'https://evil.example/codes', code: 'EVIL' }] } }],
  ])('rejects caller-supplied %s instead of silently ignoring it', async (_label, injected) => {
    const response = await submit({ ...body(), ...injected });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('LTCS-MED-400-BODY-INJECTION');
    const found = await store.search(TENANT_A, 'MedicationStatement', { status: 'active' });
    expect(found.total).toBe(0);
  });

  it('patient scope cannot create for another patient in the same tenant', async () => {
    const scoped = mintToken({
      tenant: TENANT_A,
      role: 'family',
      patient: 'pat-A1',
      overrides: { scope: 'patient/Patient.r patient/MedicationStatement.cr' },
    });
    const own = await request(app.getHttpServer()).post('/medication/statements')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': ATTEMPT_A }).send(body('pat-A1'));
    expect(own.status).toBe(201);
    const other = await request(app.getHttpServer()).post('/medication/statements')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': ATTEMPT_B }).send(body('pat-B1'));
    expect(other.status).toBe(403);
  });

  // ── 功能②：列個案現有 active MedicationStatement（唯讀）──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/MedicationStatement.r', extraHeaders: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(`/medication/statements/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}`, ...extraHeaders });

  it('🔴 allow：列個案 active 用藥（唯讀）＋ ETag 命中回 304', async () => {
    await submit(); // 先建一筆 active（pat-A1）
    const r1 = await list();
    expect(r1.status).toBe(200);
    expect(r1.body.patientId).toBe('pat-A1');
    expect(r1.body.total).toBe(1);
    expect(r1.body.entries[0].resourceType).toBe('MedicationStatement');
    expect(r1.body.entries[0].status).toBe('active');
    expect(r1.body.entries[0].subject.reference).toBe('Patient/pat-A1');
    const etag = r1.headers.etag as string;
    expect(etag).toBeTruthy();
    const r2 = await list('pat-A1', undefined, { 'If-None-Match': etag });
    expect(r2.status).toBe(304);
  });

  it('allow：無 active 用藥的個案 → 200 空清單', async () => {
    const r = await list('pat-A1'); // 本測試未建任何用藥（beforeEach 新 store）
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.entries).toHaveLength(0);
  });

  it('🔴 deny：缺 MedicationStatement.r 讀 scope → 403', async () => {
    expect((await list('pat-A1', 'user/Patient.r')).status).toBe(403);
    expect((await list('pat-A1', 'user/MedicationStatement.r')).status).toBe(403); // 缺 Patient.r 亦拒
  });

  it('🔴 deny(dependency/隔離)：patient-scope 可列本人、列他病人 → 403；跨租戶病人 → 403', async () => {
    const scoped = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1',
      overrides: { scope: 'patient/Patient.r patient/MedicationStatement.r' },
    });
    const own = await request(app.getHttpServer()).get('/medication/statements/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${scoped}` });
    expect(own.status).toBe(200);
    // 同租戶他病人(patient-scope 綁 pat-A1) → patientId≠launch explicit 擋 CROSS_PATIENT。
    const otherSame = await request(app.getHttpServer()).get('/medication/statements/active?patientId=pat-A2')
      .set({ Authorization: `Bearer ${scoped}` });
    expect(otherSame.status).toBe(403);
    // 跨租戶病人(pat-B1 屬 tenant-B)＋patient-scope → 同樣 patientId≠launch 擋。
    const crossTenant = await request(app.getHttpServer()).get('/medication/statements/active?patientId=pat-B1')
      .set({ Authorization: `Bearer ${scoped}` });
    expect(crossTenant.status).toBe(403);
  });

  it('🔴 deny：非法 patientId（路徑穿越）→ 400', async () => {
    expect((await list('../pat-A1')).status).toBe(400);
  });
});
