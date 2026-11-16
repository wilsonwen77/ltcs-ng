import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ComplaintModule } from '../src/complaint/complaint.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

// 同租戶第二位住民（測同租戶跨病人隔離）。
const patA2 = { resourceType: 'Patient', id: 'pat-A2', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }], versionId: '1' } };

// greenfield 模組：app.module.ts 尚未接線（控制 session 最後接），故同時 import AppModule（供全域 Auth/Tenant/Config）
// ＋ ComplaintModule（加 /complaints 控制器），FHIR_CLIENT override 為 FakeFhirStore。不改 app.module 即可測。
const token = (scope = 'user/Patient.r user/Task.cru', tenant = TENANT_A) =>
  mintToken({ tenant, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ patientId: 'pat-A1', description: '膳食供應延誤申訴', ...overrides });

describe('Complaint（申訴）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED, patA2]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, ComplaintModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const create = (payload: Record<string, unknown> = body(), idemKey = 'c-1', scope?: string, tenant = TENANT_A) =>
    request(app.getHttpServer()).post('/complaints')
      .set({ Authorization: `Bearer ${token(scope, tenant)}`, 'Idempotency-Key': idemKey }).send(payload);
  const setStatus = (id: string, status: unknown, extra: Record<string, unknown> = {}, scope?: string) =>
    request(app.getHttpServer()).post(`/complaints/${encodeURIComponent(id)}/status`)
      .set({ Authorization: `Bearer ${token(scope)}` }).send({ status, ...extra });

  // ── allow ──
  it('受理申訴：201、status=received＋申訴專屬碼＋病人；同 key 同內容重放→200 同一筆', async () => {
    const first = await create();
    const replay = await create();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Task');
    expect(first.body.resource.status).toBe('received');
    expect(first.body.resource.code.coding[0].code).toBe('complaint-case');
    expect(first.body.resource.for.reference).toBe('Patient/pat-A1');
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('狀態機推進：received→in-progress→completed（附回覆）；readback 帶正確 status/碼/病人', async () => {
    const c = await create(body(), 'c-sm');
    const id = c.body.resource.id;
    const inprog = await setStatus(id, 'in-progress');
    expect(inprog.status).toBe(200);
    expect(inprog.body.resource.status).toBe('in-progress');
    const done = await setStatus(id, 'completed', { resolution: '已於當日補餐並致歉' });
    expect(done.status).toBe(200);
    expect(done.body.resource.status).toBe('completed');
    expect(done.body.resource.for.reference).toBe('Patient/pat-A1');
    expect(done.body.resource.code.coding[0].code).toBe('complaint-case');
  });

  it('冪等：同 Idempotency-Key 不同內容→409', async () => {
    await create(body({ description: '甲內容' }), 'c-idem');
    const conflict = await create(body({ description: '乙內容（換了）' }), 'c-idem');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-COMPLAINT-409-IDEMPOTENCY-CONFLICT');
  });

  it('冪等（Codex M2）：同 key、同 patient/description、換 performerId→409（指紋納受理人員）', async () => {
    const first = await create(body({ performerId: 'prac-1' }), 'c-perf');
    expect(first.status).toBe(201);
    const conflict = await create(body({ performerId: 'prac-2' }), 'c-perf');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-COMPLAINT-409-IDEMPOTENCY-CONFLICT');
  });

  it('回覆去識別（write-pipeline）：resolution 含 PII→readback note 已抹為 [REDACTED-*]、不留原值', async () => {
    const c = await create(body(), 'c-deid');
    const id = c.body.resource.id;
    await setStatus(id, 'in-progress');
    const done = await setStatus(id, 'completed', { resolution: '已致電家屬 0912345678 說明處理' });
    expect(done.status).toBe(200);
    const notes = done.body.resource.note ?? [];
    const joined = JSON.stringify(notes);
    expect(joined).toContain('[REDACTED-PHONE]');
    expect(joined).not.toContain('0912345678');
  });

  // ── deny：狀態轉移 ──
  it('deny：非法狀態轉移→400；非法目標字串→400；找不到→400', async () => {
    const c = await create(body(), 'c-tr');
    const id = c.body.resource.id;
    // received 不可直接 → completed（須先 in-progress）
    expect((await setStatus(id, 'completed')).status).toBe(400);
    expect((await setStatus(id, 'completed')).body.code).toBe('LTCS-COMPLAINT-400-INVALID-TRANSITION');
    // 推進到 completed（終態）後不可再推進
    await setStatus(id, 'in-progress');
    await setStatus(id, 'completed');
    expect((await setStatus(id, 'in-progress')).status).toBe(400);
    // 非法目標字串
    expect((await setStatus(id, 'banana')).status).toBe(400);
    // 找不到
    expect((await setStatus('no-such', 'in-progress')).body.code).toBe('LTCS-COMPLAINT-400-NOT-FOUND');
  });

  // ── deny：scope ──
  it('deny：建立缺 Task.c → 403；推進缺 Task.u → 403；列表缺 Task.r → 403', async () => {
    expect((await create(body(), 'dn-c', 'user/Patient.r user/Task.r')).status).toBe(403);
    const c = await create(body(), 'dn-u');
    expect((await setStatus(c.body.resource.id, 'in-progress', {}, 'user/Patient.r user/Task.r')).status).toBe(403);
    const list = await request(app.getHttpServer()).get('/complaints/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Observation.r')}` });
    expect(list.status).toBe(403);
  });

  // ── deny：跨租戶 ──
  it('deny：跨租戶（TENANT_B token 對 pat-A1 受理）→ 403 CROSS-TENANT', async () => {
    const r = await create(body({ patientId: 'pat-A1' }), 'xt-1', 'user/Patient.r user/Task.cru', TENANT_B);
    expect(r.status).toBe(403);
    expect(String(r.body.code)).toContain('CROSS-TENANT'); // 實際碼 LTCS-AUTHZ-011-CROSS-TENANT
  });

  // ── deny：patient 層越權 ──
  it('deny：patient 層 token → 看板 403；列他人申訴 403', async () => {
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Patient.r patient/Task.r' } });
    const board = await request(app.getHttpServer()).get('/complaints/board').set({ Authorization: `Bearer ${patientToken}` });
    expect(board.status).toBe(403);
    const other = await request(app.getHttpServer()).get('/complaints/active?patientId=pat-B1').set({ Authorization: `Bearer ${patientToken}` });
    expect(other.status).toBe(403);
  });

  // ── 輸入驗證 ──
  it('缺內容→400；缺 Idempotency-Key→400；非法 patientId→400', async () => {
    expect((await create(body({ description: '' }), 'v-1')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/complaints')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
    expect((await create(body({ patientId: '../x' }), 'v-2')).status).toBe(400);
  });

  // ── dependency：列個案申訴 readback envelope ──
  it('列個案申訴：只回本病人、皆為申訴碼 Task', async () => {
    await create(body({ description: '甲' }), 'l-1');
    await create(body({ description: '乙' }), 'l-2');
    const r = await request(app.getHttpServer()).get('/complaints/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(2);
    for (const e of r.body.entries) {
      expect(e.resourceType).toBe('Task');
      expect(e.for.reference).toBe('Patient/pat-A1');
      expect(e.code.coding[0].code).toBe('complaint-case');
    }
  });

  it('隔離（Codex 測試缺口）：同租戶 pat-A2 的申訴不得出現在 pat-A1 清單', async () => {
    await create(body({ patientId: 'pat-A1', description: 'A1 的' }), 'iso-a1');
    await create(body({ patientId: 'pat-A2', description: 'A2 的' }), 'iso-a2');
    const r = await request(app.getHttpServer()).get('/complaints/active?patientId=pat-A1')
      .set({ Authorization: `Bearer ${token('user/Patient.r user/Task.r')}` });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].for.reference).toBe('Patient/pat-A1');
  });

  // ── 看板（跨住民，user 層）──
  it('看板：回全租戶申訴；status=received 過濾只回未處理', async () => {
    await create(body({ patientId: 'pat-A1', description: 'A1 申訴' }), 'bd-1');
    const c2 = await create(body({ patientId: 'pat-A1', description: 'A1 申訴2' }), 'bd-2');
    await setStatus(c2.body.resource.id, 'in-progress');
    const all = await request(app.getHttpServer()).get('/complaints/board').set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    const open = await request(app.getHttpServer()).get('/complaints/board?status=received').set({ Authorization: `Bearer ${token('user/Task.r')}` });
    expect(open.body.total).toBe(1);
  });

  it('隔離（Codex 測試缺口）：跨租戶資料不出現在看板（TENANT_B 申訴不入 TENANT_A 看板）', async () => {
    await create(body({ patientId: 'pat-A1', description: 'A 租戶申訴' }), 'xb-a', 'user/Patient.r user/Task.cru', TENANT_A);
    await create(body({ patientId: 'pat-B1', description: 'B 租戶申訴' }), 'xb-b', 'user/Patient.r user/Task.cru', TENANT_B);
    const boardA = await request(app.getHttpServer()).get('/complaints/board')
      .set({ Authorization: `Bearer ${token('user/Task.r', TENANT_A)}` });
    expect(boardA.status).toBe(200);
    expect(boardA.body.total).toBe(1);
    expect(boardA.body.entries[0].for.reference).toBe('Patient/pat-A1');
  });
});
