import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CAREGIVER_SUPPORT_CODE, CAREGIVER_SUPPORT_CODE_SYSTEM } from '../src/caregiver-support/caregiver-support.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/** 製一筆已落地的照顧者支持 Observation（供 leaky/跨病人攻防；繞過 POST 直接種）。 */
function careObs(id: string, patientId: string, tenant: string): FhirResource {
  return {
    resourceType: 'Observation', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    status: 'final',
    code: { coding: [{ system: CAREGIVER_SUPPORT_CODE_SYSTEM, code: CAREGIVER_SUPPORT_CODE }] },
    subject: { reference: `Patient/${patientId}` },
  } as FhirResource;
}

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
  it('🔴 冪等衝突：同 key 換 note → 409（同鍵不同內容，不得靜默回原 200）', async () => {
    const first = await submit({ note: '第一版備註' }, 'cs-conf');
    expect(first.status).toBe(201);
    const conflict = await submit({ note: '第二版備註' }, 'cs-conf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-CAREGIVER-409-IDEMPOTENCY-CONFLICT');
  });
  it('白名單與病人綁定失敗會拒絕', async () => {
    expect((await submit({ supportType: 'payment-calculation' }, 'cs-x')).status).toBe(400);
    expect((await submit({ relatedPersonId: 'rp-missing' }, 'cs-y')).status).toBe(403);
  });
  it('列表只回本病人的照顧者支持專屬碼', async () => {
    await submit({}, 'cs-l1'); const r = await request(app.getHttpServer()).get('/caregiver-supports/active?patientId=pat-A1').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].code.coding[0].code).toBe('caregiver-support-record');
  });

  // ── 🔴 跨病人防禦縱深：同租戶另一病人的照顧者紀錄不得混入本病人清單（移除逐筆 subject 比對即轉紅）──
  it('列表逐筆隔離：同租戶 pat-A2 的紀錄不得出現在 pat-A1 清單', async () => {
    const store = new FakeFhirStore(false, [...SEED, careObs('cs-a2', 'pat-A2', TENANT_A)]);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
    const localApp = ref.createNestApplication(); await localApp.init();
    try {
      const r = await request(localApp.getHttpServer()).get('/caregiver-supports/active?patientId=pat-A1').set({ Authorization: auth });
      expect(r.status).toBe(200); expect(r.body.total).toBe(0); expect(r.body.entries).toEqual([]);
    } finally { await localApp.close(); }
  });

  // ── 跨租戶 leaky 攻防：下游 compartment 外洩含 B 租戶紀錄 → 伺服器端逐物件授權 403 ──
  it('列表租戶隔離：leaky 下游含 B 租戶照顧者紀錄 → 403 CROSS-TENANT', async () => {
    // 威脅模型修正：leaky 下游把「本病人查詢(pat-A1)」卻混入他租戶(B)同 subject 的紀錄；
    // subject 須＝查詢的 pat-A1 才會通過 subject 過濾、抵達伺服器端逐物件授權(enforce)被擋 403。
    // （原種 pat-B1 會先被 subject 過濾剔除、根本測不到 guard＝假測，baseline 診斷 A 類。）
    const leaky = new FakeFhirStore(true, [...SEED, careObs('cs-b1', 'pat-A1', TENANT_B)]);
    const ref = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(leaky).compile();
    const localApp = ref.createNestApplication(); await localApp.init();
    try {
      const r = await request(localApp.getHttpServer()).get('/caregiver-supports/active?patientId=pat-A1').set({ Authorization: auth });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await localApp.close(); }
  });
});
