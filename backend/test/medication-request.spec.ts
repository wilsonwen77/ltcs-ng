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

const body = (patientId = 'pat-A1', code = candidate.nhiCode, extra: Record<string, unknown> = {}) => ({
  patientId, nhiCode: code, ...extra,
});

const token = (scope = 'user/Patient.r user/MedicationRequest.cr') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('MedicationRequest（開藥／醫囑）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .overrideProvider(MedicationMasterService).useValue({
        isReady: () => true,
        getByCode: (code: string) => code === candidate.nhiCode ? candidate : undefined,
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'idem-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/medication/requests')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('建立開藥醫囑：201、intent=order、帶 authoredOn 與 NHI coding；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body.created).toBe(false);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource).toMatchObject({
      resourceType: 'MedicationRequest',
      status: 'active',
      intent: 'order',
      subject: { reference: 'Patient/pat-A1' },
      meta: { profile: ['https://fhir.ltcs-ng.tw/StructureDefinition/LtcsMedicationRequest'] },
      medicationCodeableConcept: { coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: candidate.nhiCode }] },
    });
    expect(typeof first.body.resource.authoredOn).toBe('string');
    const found = await store.search(TENANT_A, 'MedicationRequest', { status: 'active' });
    expect(found.total).toBe(1);
  });

  it('🔴 冪等衝突：同 key 換 dosageText → 409（同鍵不同內容，不得靜默回原 200）', async () => {
    const first = await submit(body('pat-A1', candidate.nhiCode, { dosageText: '每日一次' }), 'rx-conf');
    expect(first.status).toBe(201);
    const conflict = await submit(body('pat-A1', candidate.nhiCode, { dosageText: '每日三次' }), 'rx-conf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-MEDREQ-409-IDEMPOTENCY-CONFLICT');
  });

  it('領域差異：同病人同藥、不同 Idempotency-Key → 可合法重開（兩筆都 201，非去重）', async () => {
    const first = await submit(body(), 'rx-key-1');
    const second = await submit(body(), 'rx-key-2');
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.resource.id).not.toBe(first.body.resource.id);
    const found = await store.search(TENANT_A, 'MedicationRequest', { status: 'active' });
    expect(found.total).toBe(2);
  });

  it('缺 Idempotency-Key header → 400', async () => {
    const r = await request(app.getHttpServer())
      .post('/medication/requests')
      .set({ Authorization: `Bearer ${token()}` })
      .send(body());
    expect(r.status).toBe(400);
  });

  it('非法 Idempotency-Key 字元 → 400', async () => {
    expect((await submit(body(), 'bad key with spaces')).status).toBe(400);
  });

  it('選填 requester／dosageText 正確映射', async () => {
    const r = await submit(body('pat-A1', candidate.nhiCode, { requesterId: 'prac-1', dosageText: '每日三次，每次一錠' }));
    expect(r.status).toBe(201);
    expect(r.body.resource.requester.reference).toBe('Practitioner/prac-1');
    expect(r.body.resource.dosageInstruction[0].text).toBe('每日三次，每次一錠');
  });

  it('非法 requesterId（路徑穿越）→ 400', async () => {
    expect((await submit(body('pat-A1', candidate.nhiCode, { requesterId: '../x' }))).status).toBe(400);
  });

  it('Tier 1 用藥護理類別：careType 映射為 category；非法值→400', async () => {
    const nurse = await submit(body('pat-A1', candidate.nhiCode, { careType: 'nursing-care' }), 'ct-1');
    expect(nurse.status).toBe(201);
    expect(nurse.body.resource.category[0].coding[0]).toMatchObject({
      system: 'https://fhir.ltcs-ng.tw/CodeSystem/medication-request-care-type',
      code: 'nursing-care',
    });
    const pharm = await submit(body('pat-A1', candidate.nhiCode, { careType: 'pharmacist-care' }), 'ct-2');
    expect(pharm.status).toBe(201);
    expect(pharm.body.resource.category[0].coding[0].code).toBe('pharmacist-care');
    expect((await submit(body('pat-A1', candidate.nhiCode, { careType: 'doctor-prescription' }), 'ct-3')).status).toBe(400);
  });

  it('假健保碼 → 400；非法 patientId → 400', async () => {
    const fake = await submit(body('pat-A1', 'FAKE'));
    expect(fake.status).toBe(400);
    expect(fake.body.code).toBe('LTCS-MEDREQ-400-UNKNOWN-NHI-CODE');
    expect((await submit(body('../pat-A1'))).status).toBe(400);
  });

  it('客戶端夾帶的 status/id/subject/coding 被伺服器覆蓋（不信客戶端）', async () => {
    const injected = await submit({
      ...body(),
      status: 'entered-in-error', intent: 'proposal', id: 'caller-id',
      subject: { reference: 'Patient/pat-B1' },
      medicationCodeableConcept: { coding: [{ system: 'https://evil.example/codes', code: 'EVIL' }] },
    });
    expect(injected.status).toBe(201);
    expect(injected.body.resource.status).toBe('active');
    expect(injected.body.resource.intent).toBe('order');
    expect(injected.body.resource.id).not.toBe('caller-id');
    expect(injected.body.resource.subject.reference).toBe('Patient/pat-A1');
  });

  it('deny：缺 create / MedicationRequest.r / Patient.r scope → 403', async () => {
    expect((await submit(body(), 'idem-x', 'user/Patient.r user/MedicationRequest.r')).status).toBe(403);
    expect((await submit(body(), 'idem-x', 'user/Patient.r user/MedicationRequest.c')).status).toBe(403);
    expect((await submit(body(), 'idem-x', 'user/MedicationRequest.c')).status).toBe(403);
  });

  it('deny：缺少/跨租戶 patient → 403，且無任何 MedicationRequest 落地', async () => {
    const r = await submit(body('pat-B1'));
    expect(r.status).toBe(403);
    const found = await store.search(TENANT_A, 'MedicationRequest', { status: 'active' });
    expect(found.total).toBe(0);
  });

  it('readback 不符請求病人 → fail-closed 403', async () => {
    const originalRead = store.read.bind(store);
    jest.spyOn(store, 'read').mockImplementation(async (partition, resourceType, id) => {
      const resource = await originalRead(partition, resourceType, id);
      if (resourceType !== 'MedicationRequest') return resource;
      return { ...resource, subject: { reference: 'Patient/pat-B1' } };
    });
    const r = await submit();
    expect(r.status).toBe(403);
  });

  it('patient-scope 不可為他病人開藥', async () => {
    const scoped = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1',
      overrides: { scope: 'patient/Patient.r patient/MedicationRequest.cr' },
    });
    const own = await request(app.getHttpServer()).post('/medication/requests')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': 'o1' }).send(body('pat-A1'));
    expect(own.status).toBe(201);
    const other = await request(app.getHttpServer()).post('/medication/requests')
      .set({ Authorization: `Bearer ${scoped}`, 'Idempotency-Key': 'o2' }).send(body('pat-B1'));
    expect(other.status).toBe(403);
  });

  // ── 列個案 active 開藥醫囑（唯讀）──
  const list = (patientId = 'pat-A1', scope = 'user/Patient.r user/MedicationRequest.r', extraHeaders: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(`/medication/requests/active?patientId=${encodeURIComponent(patientId)}`)
      .set({ Authorization: `Bearer ${token(scope)}`, ...extraHeaders });

  it('allow：列個案 active 開藥醫囑＋ETag 命中→304', async () => {
    await submit();
    const r1 = await list();
    expect(r1.status).toBe(200);
    expect(r1.body.total).toBe(1);
    expect(r1.body.entries[0].resourceType).toBe('MedicationRequest');
    expect(r1.body.entries[0].intent).toBe('order');
    const etag = r1.headers.etag as string;
    expect(etag).toBeTruthy();
    const r2 = await list('pat-A1', undefined, { 'If-None-Match': etag });
    expect(r2.status).toBe(304);
  });

  it('allow：無 active 開藥的個案 → 200 空清單', async () => {
    const r = await list('pat-A1');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
  });

  it('deny：缺 MedicationRequest.r / Patient.r → 403；非法 patientId → 400', async () => {
    expect((await list('pat-A1', 'user/Patient.r')).status).toBe(403);
    expect((await list('pat-A1', 'user/MedicationRequest.r')).status).toBe(403);
    expect((await list('../pat-A1')).status).toBe(400);
  });

  it('deny(隔離)：patient-scope 列他病人 → 403', async () => {
    const scoped = mintToken({
      tenant: TENANT_A, role: 'family', patient: 'pat-A1',
      overrides: { scope: 'patient/Patient.r patient/MedicationRequest.r' },
    });
    const own = await request(app.getHttpServer()).get('/medication/requests/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${scoped}` });
    expect(own.status).toBe(200);
    const other = await request(app.getHttpServer()).get('/medication/requests/active?patientId=pat-A2')
      .set({ Authorization: `Bearer ${scoped}` });
    expect(other.status).toBe(403);
  });
});
