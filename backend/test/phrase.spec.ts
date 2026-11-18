import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PhraseModule } from '../src/phrase/phrase.module';
import { PHRASE_CATEGORIES } from '../src/phrase/phrase.contract';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B } from './fixtures';

// greenfield 模組：app.module.ts 尚未接線（控制 session 最後接），故同時 import AppModule（供全域 Auth/Tenant/Config）
// ＋ PhraseModule（加 /phrases 控制器），FHIR_CLIENT override 為 FakeFhirStore。不改 app.module 即可測。
// 片語＝機構層資產（Basic）：scope 用 Basic.*；測試字串皆為合成假資料，非真系統片語文字（真內容待爬）。
const CRUD = 'user/Basic.cruds';
const token = (scope = 'user/Basic.r', tenant = TENANT_A) =>
  mintToken({ tenant, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ category: 'work-log', title: '晨間生理量測提醒', content: '請於早上九點完成血壓與體溫量測並記錄', ...overrides });

describe('Phrase（片語庫/片語管理）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, PhraseModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const create = (
    payload: Record<string, unknown> = body(),
    idemKey = 'p-1',
    scope = CRUD,
    tenant = TENANT_A,
  ) =>
    request(app.getHttpServer()).post('/phrases')
      .set({ Authorization: `Bearer ${token(scope, tenant)}`, 'Idempotency-Key': idemKey }).send(payload);
  const list = (scope = 'user/Basic.r', tenant = TENANT_A, qs = '') =>
    request(app.getHttpServer()).get(`/phrases${qs}`).set({ Authorization: `Bearer ${token(scope, tenant)}` });
  const getOne = (id: string, scope = 'user/Basic.r', tenant = TENANT_A) =>
    request(app.getHttpServer()).get(`/phrases/${encodeURIComponent(id)}`).set({ Authorization: `Bearer ${token(scope, tenant)}` });
  const update = (id: string, payload: Record<string, unknown>, scope = CRUD, tenant = TENANT_A) =>
    request(app.getHttpServer()).post(`/phrases/${encodeURIComponent(id)}`).set({ Authorization: `Bearer ${token(scope, tenant)}` }).send(payload);
  const del = (id: string, scope = CRUD, tenant = TENANT_A) =>
    request(app.getHttpServer()).delete(`/phrases/${encodeURIComponent(id)}`).set({ Authorization: `Bearer ${token(scope, tenant)}` });

  // ── allow ──
  it('建片語：201、分類碼＋標題/內容＋本租戶綁定；同 key 同內容重放→200 同一筆', async () => {
    const first = await create();
    const replay = await create();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Basic');
    expect(first.body.resource.code.coding[0].code).toBe('work-log');
    expect(first.body.resource.extension.find((e: { url?: string }) => e.url?.endsWith('phrase-title')).valueString).toBe('晨間生理量測提醒');
    expect(first.body.resource.extension.find((e: { url?: string }) => e.url?.endsWith('phrase-content')).valueString).toBe('請於早上九點完成血壓與體溫量測並記錄');
    expect(first.body.resource.meta.security.some((t: { code?: string }) => t.code === TENANT_A)).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('11 分類白名單全部可建（enum 正向：逐一 201，碼落地正確）', async () => {
    let i = 0;
    for (const category of PHRASE_CATEGORIES) {
      const r = await create(body({ category, title: `t-${category}`, content: `c-${category}` }), `cat-${i++}`);
      expect(r.status).toBe(201);
      expect(r.body.resource.code.coding[0].code).toBe(category);
    }
    expect(PHRASE_CATEGORIES.length).toBe(11);
  });

  it('冪等：同 Idempotency-Key 不同內容→409', async () => {
    await create(body({ content: '甲內容' }), 'p-idem');
    const conflict = await create(body({ content: '乙內容（換了）' }), 'p-idem');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-PHRASE-409-IDEMPOTENCY-CONFLICT');
  });

  it('CRUD：讀單筆→更新內容→刪除後讀回不存在(400)', async () => {
    const c = await create(body(), 'crud-1');
    const id = c.body.resource.id;
    const got = await getOne(id);
    expect(got.status).toBe(200);
    expect(got.body.resource.id).toBe(id);
    const up = await update(id, { content: '改為下午三點完成量測' });
    expect(up.status).toBe(200);
    expect(up.body.resource.extension.find((e: { url?: string }) => e.url?.endsWith('phrase-content')).valueString).toBe('改為下午三點完成量測');
    const d = await del(id);
    expect(d.status).toBe(200);
    expect(d.body.deleted).toBe(true);
    expect((await getOne(id)).status).toBe(400);
  });

  it('去識別（write-pipeline）：標題/內容含 PII→readback 已抹為 [REDACTED-*]、不留原值', async () => {
    const c = await create(body({ title: '聯絡張先生 0912345678', content: '身分證 A123456789 後續處理' }), 'p-deid');
    expect(c.status).toBe(201);
    const joined = JSON.stringify(c.body.resource);
    expect(joined).toContain('[REDACTED-PHONE]');
    expect(joined).not.toContain('0912345678');
    expect(joined).toContain('[REDACTED-ID]');
    expect(joined).not.toContain('A123456789');
  });

  // ── deny：scope ──
  it('deny：建立缺 Basic.c → 403', async () => {
    expect((await create(body(), 'dn-c', 'user/Basic.rs')).status).toBe(403);
  });

  // ── deny：分類 enum 白名單 ──
  it('deny：分類白名單外→400（enum 強制）；更新非片語 id→400-NOT-FOUND', async () => {
    expect((await create(body({ category: 'xxx' }), 'enum-1')).status).toBe(400);
    expect((await create(body({ category: '' }), 'enum-2')).status).toBe(400);
    // 既有 seed 的 Patient 'pat-A1' 非片語 → 更新/刪除/讀皆 400-NOT-FOUND（型別防禦）
    const r = await update('pat-A1', { content: 'x' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LTCS-PHRASE-400-NOT-FOUND');
  });

  // ── deny：跨租戶 ──
  it('deny：跨租戶（TENANT_B 更新/刪除 TENANT_A 片語）→ 403 CROSS-TENANT', async () => {
    const c = await create(body(), 'xt-1', CRUD, TENANT_A);
    const id = c.body.resource.id;
    const up = await update(id, { content: '惡意改' }, CRUD, TENANT_B);
    expect(up.status).toBe(403);
    expect(String(up.body.code)).toContain('CROSS-TENANT');
    const d = await del(id, CRUD, TENANT_B);
    expect(d.status).toBe(403);
    expect(String(d.body.code)).toContain('CROSS-TENANT');
  });

  // ── deny：patient 層不得管片語（建/列/讀/改/刪皆 403）──
  it('deny：patient-scope token → 建立/列表/讀/更新/刪除皆 403（片語非病人資料）', async () => {
    const c = await create(body(), 'p-seed');
    const id = c.body.resource.id;
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Basic.cruds' } });
    const auth = { Authorization: `Bearer ${patientToken}` };
    const cr = await request(app.getHttpServer()).post('/phrases').set({ ...auth, 'Idempotency-Key': 'pp-1' }).send(body());
    expect(cr.status).toBe(403);
    expect((await request(app.getHttpServer()).get('/phrases').set(auth)).status).toBe(403);
    expect((await request(app.getHttpServer()).get(`/phrases/${id}`).set(auth)).status).toBe(403);
    expect((await request(app.getHttpServer()).post(`/phrases/${id}`).set(auth).send({ content: 'x' })).status).toBe(403);
    expect((await request(app.getHttpServer()).delete(`/phrases/${id}`).set(auth)).status).toBe(403);
  });

  // ── 輸入驗證 ──
  it('缺標題/內容→400；缺 Idempotency-Key→400', async () => {
    expect((await create(body({ title: '' }), 'v-1')).status).toBe(400);
    expect((await create(body({ content: '' }), 'v-2')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/phrases').set({ Authorization: `Bearer ${token(CRUD)}` }).send(body());
    expect(noKey.status).toBe(400);
  });

  // ── dependency：列表 envelope＋分類過濾＋租戶隔離 ──
  it('列表：回 {total, entries}、皆為片語 Basic；?category 過濾生效；TENANT_B 不現於 TENANT_A 列表', async () => {
    await create(body({ category: 'work-log', title: '甲' }), 'l-1');
    await create(body({ category: 'care-goal', title: '乙' }), 'l-2');
    await create(body({ title: 'B 的' }), 'l-b', CRUD, TENANT_B);
    const all = await list('user/Basic.r', TENANT_A);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    for (const e of all.body.entries) {
      expect(e.resourceType).toBe('Basic');
      expect(PHRASE_CATEGORIES).toContain(e.code.coding[0].code);
      expect(e.meta.security.some((t: { code?: string }) => t.code === TENANT_A)).toBe(true);
    }
    const goals = await list('user/Basic.r', TENANT_A, '?category=care-goal');
    expect(goals.body.total).toBe(1);
    expect(goals.body.entries[0].code.coding[0].code).toBe('care-goal');
  });

  // ── dependency：malformed Bundle → 503（三種故意違規皆被擋：非 Bundle／type≠searchset／entry 非陣列）──
  it('上游回應非合法 searchset Bundle → 503（不假綠）', async () => {
    const bad = [
      { resourceType: 'OperationOutcome' },
      { resourceType: 'Bundle', type: 'collection', entry: [] },
      { resourceType: 'Bundle', type: 'searchset', entry: 'not-an-array' },
    ];
    for (const shape of bad) {
      store.search = (async () => shape) as unknown as typeof store.search;
      const r = await list('user/Basic.r', TENANT_A);
      expect(r.status).toBe(503);
      expect(r.body.code).toBe('LTCS-PHRASE-503-MALFORMED-BUNDLE');
    }
  });
});
