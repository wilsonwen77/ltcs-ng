import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ActivityModule } from '../src/activity/activity.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { ACTIVITY_CODE, ACTIVITY_CODE_SYSTEM, ACTIVITY_PHASE_MARKER, ACTIVITY_PHASE_SYSTEM } from '../src/activity/activity.contract';
import { FhirResource } from '../src/tenant/tenant-authz.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/** 製一筆已落地的活動 Observation（供 leaky/跨病人攻防；繞過 POST 直接種）。 */
function activityObs(id: string, patientId: string, tenant: string): FhirResource {
  return {
    resourceType: 'Observation', id,
    meta: { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' },
    status: 'final',
    code: { coding: [{ system: ACTIVITY_CODE_SYSTEM, code: ACTIVITY_CODE }] },
    subject: { reference: `Patient/${patientId}` },
  } as FhirResource;
}

// ActivityModule 併掛於 AppModule（控制 session 最後統一接線 app.module；本測試不改共享整合檔）。
async function boot(store: FakeFhirStore): Promise<INestApplication> {
  const ref = await Test.createTestingModule({ imports: [AppModule, ActivityModule] }).overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = ref.createNestApplication(); await app.init(); return app;
}

describe('Activity record skeleton', () => {
  let app: INestApplication;
  beforeEach(async () => { app = await boot(new FakeFhirStore(false)); });
  afterEach(async () => app?.close());

  // supervisor（user/*）但明確給 Observation.c（建立）＋ r/s。
  const auth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.rs user/Observation.crs' } })}`;
  const submit = (body: Record<string, unknown> = {}, key = 'act-1') => request(app.getHttpServer()).post('/activities').set({ Authorization: auth, 'Idempotency-Key': key }).send({ patientId: 'pat-A1', activityType: 'physical-exercise', phase: 'scheduled', ...body });

  it('allow：建立活動記錄＋冪等重放回原筆；readback 帶 activityType 與 phase', async () => {
    const first = await submit({ phase: 'checked-in' }); const replay = await submit({ phase: 'checked-in' });
    expect(first.status).toBe(201); expect(first.body.resource.resourceType).toBe('Observation');
    expect(first.body.resource.valueCodeableConcept.coding[0]).toMatchObject({ system: ACTIVITY_CODE_SYSTEM, code: 'physical-exercise' });
    // dependency：phase component 回讀驗證（排程/簽到/成效三階段其一）。
    const phaseComp = first.body.resource.component.find((c: any) => c.code.coding.some((x: any) => x.system === ACTIVITY_PHASE_SYSTEM && x.code === ACTIVITY_PHASE_MARKER));
    expect(phaseComp.valueCodeableConcept.coding[0]).toMatchObject({ system: ACTIVITY_PHASE_SYSTEM, code: 'checked-in' });
    expect(replay.status).toBe(200); expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('allow：三階段 scheduled/checked-in/outcome 皆可建立（活動生命週期）', async () => {
    const s = await submit({ phase: 'scheduled' }, 'act-s');
    const c = await submit({ phase: 'checked-in' }, 'act-c');
    const o = await submit({ phase: 'outcome', note: '個案參與度高、情緒穩定' }, 'act-o');
    expect([s.status, c.status, o.status]).toEqual([201, 201, 201]);
  });

  it('🔴 冪等衝突：同 key 換 note → 409（同鍵不同內容，不得靜默回原 200）', async () => {
    const first = await submit({ phase: 'outcome', note: '第一版成效' }, 'act-conf');
    expect(first.status).toBe(201);
    const conflict = await submit({ phase: 'outcome', note: '第二版成效' }, 'act-conf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-ACTIVITY-409-IDEMPOTENCY-CONFLICT');
  });

  it('deny：非白名單 activityType（含計價類）與非法 phase → 400', async () => {
    expect((await submit({ activityType: 'fee-calculation' }, 'act-x')).status).toBe(400);
    expect((await submit({ phase: 'billed' }, 'act-y')).status).toBe(400);
  });

  it('deny：缺 Observation.c scope → 403 INSUFFICIENT-SCOPE', async () => {
    const noCreate = `Bearer ${mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/Patient.rs user/Observation.rs' } })}`;
    const r = await request(app.getHttpServer()).post('/activities').set({ Authorization: noCreate, 'Idempotency-Key': 'act-ns' }).send({ patientId: 'pat-A1', activityType: 'physical-exercise', phase: 'scheduled' });
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('INSUFFICIENT-SCOPE');
  });

  it('deny：跨租戶（A 帳號建 B 病人）→ 403 CROSS-TENANT', async () => {
    const r = await submit({ patientId: 'pat-B1' }, 'act-xt');
    expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
  });

  it('deny：patient-scope 跨住民（launch pat-A1 建 pat-A2）→ 403 CROSS-PATIENT', async () => {
    // pat-A2 須為同租戶合法病人，否則會先因 readback not-found 擲 CROSS-TENANT；此處要驗 patient-scope 攔截。
    const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } } as FhirResource;
    const localApp = await boot(new FakeFhirStore(false, [...SEED, patA2]));
    try {
      const famAuth = `Bearer ${mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.rs patient/Observation.crs' } })}`;
      const r = await request(localApp.getHttpServer()).post('/activities').set({ Authorization: famAuth, 'Idempotency-Key': 'act-cp' }).send({ patientId: 'pat-A2', activityType: 'physical-exercise', phase: 'scheduled' });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-PATIENT');
    } finally { await localApp.close(); }
  });

  it('list：只回本病人的活動專屬碼', async () => {
    await submit({}, 'act-l1');
    const r = await request(app.getHttpServer()).get('/activities/active?patientId=pat-A1').set({ Authorization: auth });
    expect(r.status).toBe(200); expect(r.body.total).toBe(1); expect(r.body.entries[0].code.coding[0].code).toBe('activity-record');
  });

  // ── 🔴 跨病人防禦縱深：同租戶另一病人的活動紀錄不得混入本病人清單（移除逐筆 subject 比對即轉紅）──
  it('list 逐筆隔離：同租戶 pat-A2 的活動不得出現在 pat-A1 清單', async () => {
    const localApp = await boot(new FakeFhirStore(false, [...SEED, activityObs('act-a2', 'pat-A2', TENANT_A)]));
    try {
      const r = await request(localApp.getHttpServer()).get('/activities/active?patientId=pat-A1').set({ Authorization: auth });
      expect(r.status).toBe(200); expect(r.body.total).toBe(0); expect(r.body.entries).toEqual([]);
    } finally { await localApp.close(); }
  });

  // ── 跨租戶 leaky 攻防：下游 compartment 外洩含 B 租戶紀錄 → 伺服器端逐物件授權 403 ──
  it('list 租戶隔離：leaky 下游含 B 租戶活動 → 403 CROSS-TENANT', async () => {
    const localApp = await boot(new FakeFhirStore(true, [...SEED, activityObs('act-b1', 'pat-B1', TENANT_B)]));
    try {
      const r = await request(localApp.getHttpServer()).get('/activities/active?patientId=pat-A1').set({ Authorization: auth });
      expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toContain('CROSS-TENANT');
    } finally { await localApp.close(); }
  });
});
