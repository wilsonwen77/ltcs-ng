import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { MedicationMasterService } from '../src/medication/medication-master.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A } from './fixtures';

const CODE = 'A100000001';
const candidate = {
  nhiCode: CODE, nameZh: '有效測試藥', nameEn: 'x', form: '錠劑', dose: '5', doseUnit: 'mg',
  manufacturer: 'm', atcCode: '', atcLabel: '', highAlert: null, controlled: false,
};

const TENANT_SYSTEM = 'https://ltcs-ng.tw/fhir/tenant';
// SEED 只有 pat-A1；對人測試需第二個 tenant-A 病人，於此補一個 pat-A2（帶 tenant-A tag）。
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

const token = (scope: string) => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
const ADMIN_SCOPE = 'user/Patient.r user/MedicationRequest.r user/MedicationAdministration.cr';
const ORDER_SCOPE = 'user/Patient.r user/MedicationRequest.cr';

describe('MedicationAdministration（給藥 eMAR）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED, patA2]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .overrideProvider(MedicationMasterService).useValue({
        isReady: () => true,
        getByCode: (c: string) => (c === CODE ? candidate : undefined),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterEach(async () => app?.close());

  async function createOrder(patientId = 'pat-A1', code = CODE): Promise<string> {
    const r = await request(app.getHttpServer()).post('/medication/requests')
      .set({ Authorization: `Bearer ${token(ORDER_SCOPE)}`, 'Idempotency-Key': `ord-${patientId}-${code}` })
      .send({ patientId, nhiCode: code });
    expect(r.status).toBe(201);
    return r.body.resource.id;
  }

  const administer = (payload: Record<string, unknown>, idemKey = 'adm-1', scope = ADMIN_SCOPE) =>
    request(app.getHttpServer()).post('/medication/administrations')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey }).send(payload);

  it('給藥 completed：綁醫囑、五對對人+對藥通過，201；同 key 重放→200', async () => {
    const orderId = await createOrder();
    const first = await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed', dose: '1 錠', route: 'PO' });
    // 真冪等重放＝相同內容（含 dose/route）才回原筆 200；若換內容則為 409（見下一測試）。
    const replay = await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed', dose: '1 錠', route: 'PO' });
    expect(first.status).toBe(201);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    expect(first.body.resource).toMatchObject({
      resourceType: 'MedicationAdministration', status: 'completed',
      subject: { reference: 'Patient/pat-A1' }, request: { reference: `MedicationRequest/${orderId}` },
    });
    expect(first.body.resource.dosage.text).toBe('1 錠');
    expect(first.body.resource.dosage.route.text).toBe('PO');
  });

  it.each<[string, Record<string, unknown>]>([
    ['dose', { dose: '2 錠' }],
    ['route', { route: 'IV' }],
    ['effectiveDateTime', { performedDateTime: '2026-02-02T09:00:00Z' }],
    ['performer', { performerId: 'prac-2' }],
    ['note', { note: 'n2' }],
  ])('🔴 冪等衝突：同 key 換 %s → 409（同鍵不同內容，不得靜默回原 200）', async (label, change) => {
    const orderId = await createOrder();
    const base = {
      patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed',
      dose: '1 錠', route: 'PO', performedDateTime: '2026-01-01T08:00:00Z', performerId: 'prac-1', note: 'n1',
    };
    const key = `adm-conf-${label}`;
    const first = await administer(base, key);
    expect(first.status).toBe(201);
    const conflict = await administer({ ...base, ...change }, key);
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-MEDADM-409-IDEMPOTENCY-CONFLICT');
  });

  it('🔴 五對對藥失敗：給與醫囑不同的藥 → 400 DRUG-MISMATCH（故意違規被擋）', async () => {
    const orderId = await createOrder('pat-A1', CODE);
    const r = await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: 'B200000002', status: 'completed' }, 'adm-x');
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LTCS-MEDADM-400-DRUG-MISMATCH');
  });

  it('🔴 五對對人失敗：給藥對象非醫囑病人 → 400 PATIENT-MISMATCH（故意違規被擋）', async () => {
    const orderId = await createOrder('pat-A1', CODE);
    const r = await administer({ patientId: 'pat-A2', medicationRequestId: orderId, nhiCode: CODE, status: 'completed' }, 'adm-y');
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LTCS-MEDADM-400-PATIENT-MISMATCH');
  });

  it('not-done 必附未給藥原因：缺→400；附→201 statusReason', async () => {
    const orderId = await createOrder();
    expect((await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'not-done' }, 'nd-1')).status).toBe(400);
    const ok = await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'not-done', notGivenReason: '個案外出' }, 'nd-2');
    expect(ok.status).toBe(201);
    expect(ok.body.resource.status).toBe('not-done');
    expect(ok.body.resource.statusReason[0].text).toBe('個案外出');
  });

  it('醫囑不存在 → 400 ORDER-NOT-FOUND；非法 status → 400；缺 Idempotency-Key → 400', async () => {
    expect((await administer({ patientId: 'pat-A1', medicationRequestId: 'no-such', nhiCode: CODE, status: 'completed' }, 'nf-1')).status).toBe(400);
    const orderId = await createOrder();
    expect((await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'bogus' }, 'st-1')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/medication/administrations')
      .set({ Authorization: `Bearer ${token(ADMIN_SCOPE)}` }).send({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed' });
    expect(noKey.status).toBe(400);
  });

  it('deny：缺 MedicationAdministration.c / .r 或 Patient.r / MedicationRequest.r → 403', async () => {
    const orderId = await createOrder();
    const payload = { patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed' };
    expect((await administer(payload, 'dz-1', 'user/Patient.r user/MedicationRequest.r user/MedicationAdministration.r')).status).toBe(403);
    expect((await administer(payload, 'dz-2', 'user/Patient.r user/MedicationRequest.r user/MedicationAdministration.c')).status).toBe(403);
    expect((await administer(payload, 'dz-3', 'user/MedicationRequest.r user/MedicationAdministration.cr')).status).toBe(403);
  });

  it('列個案給藥紀錄：回本病人 MedicationAdministration', async () => {
    const orderId = await createOrder();
    await administer({ patientId: 'pat-A1', medicationRequestId: orderId, nhiCode: CODE, status: 'completed' }, 'li-1');
    const r = await request(app.getHttpServer()).get('/medication/administrations/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/MedicationAdministration.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].resourceType).toBe('MedicationAdministration');
  });
});
