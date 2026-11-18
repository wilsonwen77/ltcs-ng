import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AnnouncementModule } from '../src/announcement/announcement.module';
import {
  ANNOUNCEMENT_CATEGORY_SYSTEM,
  ANNOUNCEMENT_SYSTEM_SCOPE_RESOURCE,
  ANNOUNCEMENT_SYSTEM_TENANT,
} from '../src/announcement/announcement.contract';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

// 系統公告管理 token 的 scope：一般 Communication.cru ＋ 專屬 system-admin 特權標記（雙鎖第二道）。
const SYS_SCOPE = `user/Communication.cru system/${ANNOUNCEMENT_SYSTEM_SCOPE_RESOURCE}.c`;

// greenfield 模組：app.module.ts 尚未接線（控制 session 最後接），故同時 import AppModule（供全域 Auth/Tenant/Config）
// ＋ AnnouncementModule（加 /announcements 控制器），FHIR_CLIENT override 為 FakeFhirStore。不改 app.module 即可測。
const token = (scope = 'user/Communication.cru', tenant = TENANT_A) =>
  mintToken({ tenant, role: 'supervisor', overrides: { scope } });
const body = (overrides: Record<string, unknown> = {}) =>
  ({ category: 'institution', title: '本月消防演練公告', content: '本週五上午十點全院消防演練', audience: 'all-staff', ...overrides });

describe('Announcement（公告/訊息管理）endpoint', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  beforeEach(async () => {
    store = new FakeFhirStore(false, [...SEED]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, AnnouncementModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const create = (
    payload: Record<string, unknown> = body(),
    idemKey = 'a-1',
    scope?: string,
    tenant = TENANT_A,
  ) =>
    request(app.getHttpServer()).post('/announcements')
      .set({ Authorization: `Bearer ${token(scope, tenant)}`, 'Idempotency-Key': idemKey }).send(payload);
  const setStatus = (id: string, status: unknown, scope?: string, tenant = TENANT_A) =>
    request(app.getHttpServer()).post(`/announcements/${encodeURIComponent(id)}/status`)
      .set({ Authorization: `Bearer ${token(scope, tenant)}` }).send({ status });
  const list = (scope = 'user/Communication.r', tenant = TENANT_A, qs = '') =>
    request(app.getHttpServer()).get(`/announcements${qs}`).set({ Authorization: `Bearer ${token(scope, tenant)}` });

  // ── allow ──
  it('建公告：201、status=preparation（草稿）＋類型碼＋標題/內容＋本租戶綁定；同 key 同內容重放→200 同一筆', async () => {
    const first = await create();
    const replay = await create();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('Communication');
    expect(first.body.resource.status).toBe('preparation');
    expect(first.body.resource.category[0].coding[0].code).toBe('institution');
    expect(first.body.resource.topic.text).toBe('本月消防演練公告');
    expect(first.body.resource.payload[0].contentString).toBe('本週五上午十點全院消防演練');
    expect(first.body.resource.meta.security.some((t: { code?: string }) => t.code === TENANT_A)).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
  });

  it('狀態機：preparation→in-progress（發布，記錄 sent）→stopped（下架）', async () => {
    const c = await create(body(), 'a-sm');
    const id = c.body.resource.id;
    const pub = await setStatus(id, 'in-progress');
    expect(pub.status).toBe(200);
    expect(pub.body.resource.status).toBe('in-progress');
    expect(typeof pub.body.resource.sent).toBe('string');
    const down = await setStatus(id, 'stopped');
    expect(down.status).toBe(200);
    expect(down.body.resource.status).toBe('stopped');
  });

  it('冪等：同 Idempotency-Key 不同內容→409', async () => {
    await create(body({ content: '甲內容' }), 'a-idem');
    const conflict = await create(body({ content: '乙內容（換了）' }), 'a-idem');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('LTCS-ANNOUNCEMENT-409-IDEMPOTENCY-CONFLICT');
  });

  it('系統公告跨租戶唯讀：系統租戶發布後 A/B 租戶皆讀得到；機構租戶對系統公告寫入→403 CROSS-TENANT', async () => {
    const sys = await create(body({ category: 'system', title: '全國長照政策更新' }), 'sys-x', SYS_SCOPE, ANNOUNCEMENT_SYSTEM_TENANT);
    expect(sys.status).toBe(201);
    const sysId = sys.body.resource.id;
    const pub = await setStatus(sysId, 'in-progress', SYS_SCOPE, ANNOUNCEMENT_SYSTEM_TENANT);
    expect(pub.status).toBe(200);
    // 跨租戶唯讀：A 與 B 都讀得到此已發布系統公告
    const listA = await list('user/Communication.r', TENANT_A);
    const listB = await list('user/Communication.r', TENANT_B);
    expect(listA.body.entries.some((e: { id?: string; status?: string }) => e.id === sysId && e.status === 'in-progress')).toBe(true);
    expect(listB.body.entries.some((e: { id?: string }) => e.id === sysId)).toBe(true);
    // 機構租戶（TENANT_A）不得寫系統公告（唯讀保證）→403 CROSS-TENANT
    const r = await setStatus(sysId, 'stopped', 'user/Communication.cru', TENANT_A);
    expect(r.status).toBe(403);
    expect(String(r.body.code)).toContain('CROSS-TENANT');
  });

  it('未發布系統公告（草稿）不對其他租戶顯示（唯讀面只回已發布）', async () => {
    const sys = await create(body({ category: 'system', title: '草稿政策' }), 'sys-draft', SYS_SCOPE, ANNOUNCEMENT_SYSTEM_TENANT);
    const sysId = sys.body.resource.id;
    const listA = await list('user/Communication.r', TENANT_A);
    expect(listA.body.entries.some((e: { id?: string }) => e.id === sysId)).toBe(false);
  });

  it('退修2輪 Major：tenant=__system__ 但缺專屬 scope（只有 Communication.c）建系統公告 → 403（雙鎖第二道，特權不押單一 claim）', async () => {
    const r = await create(body({ category: 'system', title: '偽系統公告' }), 'noadmin-1', 'user/Communication.cru', ANNOUNCEMENT_SYSTEM_TENANT);
    expect(r.status).toBe(403);
    expect(String(r.body.code)).toContain('SCOPE');
  });

  it('去識別（write-pipeline）：標題/內容含 PII→readback 已抹為 [REDACTED-*]、不留原值', async () => {
    const c = await create(body({ title: '聯絡張先生 0912345678', content: '身分證 A123456789 後續處理' }), 'a-deid');
    expect(c.status).toBe(201);
    const joined = JSON.stringify(c.body.resource);
    expect(joined).toContain('[REDACTED-PHONE]');
    expect(joined).not.toContain('0912345678');
    expect(joined).toContain('[REDACTED-ID]');
    expect(joined).not.toContain('A123456789');
  });

  // ── deny：scope ──
  it('deny：建立缺 Communication.c → 403', async () => {
    expect((await create(body(), 'dn-c', 'user/Communication.rs')).status).toBe(403);
  });

  // ── deny：跨租戶機構公告 ──
  it('deny：跨租戶（TENANT_B 對 TENANT_A 機構公告推進狀態）→ 403 CROSS-TENANT', async () => {
    const c = await create(body(), 'xt-a', 'user/Communication.cru', TENANT_A);
    const r = await setStatus(c.body.resource.id, 'in-progress', 'user/Communication.cru', TENANT_B);
    expect(r.status).toBe(403);
    expect(String(r.body.code)).toContain('CROSS-TENANT');
  });

  // ── deny：非法狀態轉移 ──
  it('deny：非法狀態轉移→400；非法目標字串→400；找不到→400', async () => {
    const c = await create(body(), 'a-tr');
    const id = c.body.resource.id;
    // preparation→stopped（作廢草稿）合法；stopped 為終態
    expect((await setStatus(id, 'stopped')).status).toBe(200);
    expect((await setStatus(id, 'in-progress')).status).toBe(400);
    expect((await setStatus(id, 'in-progress')).body.code).toBe('LTCS-ANNOUNCEMENT-400-INVALID-TRANSITION');
    // 非法目標字串
    expect((await setStatus(id, 'banana')).status).toBe(400);
    // 找不到
    expect((await setStatus('no-such', 'in-progress')).body.code).toBe('LTCS-ANNOUNCEMENT-400-NOT-FOUND');
  });

  // ── deny：patient 層不得管公告（建立/列表/狀態推進皆 403）──
  it('deny：patient-scope token → 建立/列表/狀態推進皆 403（公告非病人資料、不得管）', async () => {
    // 先用合法機構 token 建一筆，取得真實 id 供 patient-scope 試推進。
    const c = await create(body(), 'p-seed');
    const id = c.body.resource.id;
    const patientToken = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1', overrides: { scope: 'patient/Communication.cru' } });
    const cr = await request(app.getHttpServer()).post('/announcements')
      .set({ Authorization: `Bearer ${patientToken}`, 'Idempotency-Key': 'p-1' }).send(body());
    expect(cr.status).toBe(403);
    const ls = await request(app.getHttpServer()).get('/announcements').set({ Authorization: `Bearer ${patientToken}` });
    expect(ls.status).toBe(403);
    // Minor（退修2輪）：狀態推進(updateStatus) 補 patient-scope 負向。
    const st = await request(app.getHttpServer()).post(`/announcements/${id}/status`)
      .set({ Authorization: `Bearer ${patientToken}` }).send({ status: 'in-progress' });
    expect(st.status).toBe(403);
  });

  // ── deny：類型／租戶一致性 ──
  it('deny：機構租戶建系統公告→403 CROSS-TENANT；系統租戶建機構公告→400', async () => {
    const r1 = await create(body({ category: 'system' }), 'ct-1', 'user/Communication.cru', TENANT_A);
    expect(r1.status).toBe(403);
    expect(String(r1.body.code)).toContain('CROSS-TENANT');
    const r2 = await create(body({ category: 'institution' }), 'ct-2', 'user/Communication.cru', ANNOUNCEMENT_SYSTEM_TENANT);
    expect(r2.status).toBe(400);
    expect(r2.body.code).toBe('LTCS-ANNOUNCEMENT-400-CATEGORY-TENANT');
  });

  // ── 輸入驗證 ──
  it('缺標題/內容/對象→400；非法類型→400；缺 Idempotency-Key→400', async () => {
    expect((await create(body({ title: '' }), 'v-1')).status).toBe(400);
    expect((await create(body({ content: '' }), 'v-2')).status).toBe(400);
    expect((await create(body({ audience: '' }), 'v-3')).status).toBe(400);
    expect((await create(body({ category: 'xxx' }), 'v-4')).status).toBe(400);
    const noKey = await request(app.getHttpServer()).post('/announcements')
      .set({ Authorization: `Bearer ${token()}` }).send(body());
    expect(noKey.status).toBe(400);
  });

  // ── dependency：列表 readback envelope＋隔離 ──
  it('列表：回 {total, entries}、皆為公告 Communication；status/category 過濾生效', async () => {
    await create(body({ title: '甲' }), 'l-1');
    const c2 = await create(body({ title: '乙' }), 'l-2');
    await setStatus(c2.body.resource.id, 'in-progress');
    const all = await list('user/Communication.r', TENANT_A);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    for (const e of all.body.entries) {
      expect(e.resourceType).toBe('Communication');
      expect(['system', 'institution']).toContain(e.category[0].coding[0].code);
    }
    const pub = await list('user/Communication.r', TENANT_A, '?status=in-progress');
    expect(pub.body.total).toBe(1);
    const inst = await list('user/Communication.r', TENANT_A, '?category=institution');
    expect(inst.body.total).toBe(2);
  });

  it('隔離：TENANT_B 機構公告不得出現在 TENANT_A 列表', async () => {
    await create(body({ title: 'A 的' }), 'iso-a', 'user/Communication.cru', TENANT_A);
    await create(body({ title: 'B 的' }), 'iso-b', 'user/Communication.cru', TENANT_B);
    const r = await list('user/Communication.r', TENANT_A);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0].meta.security.some((t: { code?: string }) => t.code === TENANT_A)).toBe(true);
  });

  // ── 高風險邊界實證（控制 session 升審硬要求 c②）：系統讀路徑餵 leaky 下游→fail-closed 不外洩 ──
  it('故意違規：系統讀 allowlist 下游外洩他租戶 institution 記錄 → enforce(保留碼) fail-closed 403（跨租戶不外送）', async () => {
    // TENANT_B caller 無自有公告（Part A 乾淨）；攔截系統分區 search，於系統 bundle 注入他租戶(TENANT_A) institution 記錄模擬下游外洩。
    const realSearch = store.search.bind(store);
    store.search = (async (partition: string, rt: string, q?: unknown) => {
      const bundle = await realSearch(partition, rt, q as never);
      if (partition === ANNOUNCEMENT_SYSTEM_TENANT) {
        const leaked = {
          resourceType: 'Communication', id: 'leak-xtenant',
          meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] },
          category: [{ coding: [{ system: ANNOUNCEMENT_CATEGORY_SYSTEM, code: 'institution' }] }],
          status: 'in-progress',
        };
        (bundle as { entry?: unknown[] }).entry = [...((bundle as { entry?: unknown[] }).entry ?? []), { resource: leaked }];
      }
      return bundle;
    }) as unknown as typeof store.search;
    const r = await list('user/Communication.r', TENANT_B);
    // fail-closed：整包回應被擋(403 CROSS-TENANT)，外洩記錄「不被當資料回傳」(無 entries)。
    expect(r.status).toBe(403);
    expect(String(r.body.code)).toContain('CROSS-TENANT');
    expect(r.body.entries).toBeUndefined();
    expect(r.body.total).toBeUndefined();
    // 註：enforce 的錯誤診斷訊息含資源 type/id(共享 tenant-authz 既有行為、非我範圍)，
    // 但那是 id 而非內容/PII，且請求已被擋；資料面(category/內容/tag)未外送。
  });

  // ── Minor（退修2輪）：allowlist 第二條件 category=system 獨立作用（非靠 enforce）──
  it('系統分區若混入 __system__-tag 但 category=institution 記錄 → allowlist category=system 條件濾掉（不外露）', async () => {
    const realSearch = store.search.bind(store);
    store.search = (async (partition: string, rt: string, q?: unknown) => {
      const bundle = await realSearch(partition, rt, q as never);
      if (partition === ANNOUNCEMENT_SYSTEM_TENANT) {
        // tag 合法(__system__)故 enforce(保留碼) 放行；但 category=institution → 應被 allowlist 第二條件擋。
        const sneaky = {
          resourceType: 'Communication', id: 'sys-tag-inst-cat',
          meta: { security: [{ system: TENANT_SYSTEM, code: ANNOUNCEMENT_SYSTEM_TENANT }] },
          category: [{ coding: [{ system: ANNOUNCEMENT_CATEGORY_SYSTEM, code: 'institution' }] }],
          status: 'in-progress',
        };
        (bundle as { entry?: unknown[] }).entry = [...((bundle as { entry?: unknown[] }).entry ?? []), { resource: sneaky }];
      }
      return bundle;
    }) as unknown as typeof store.search;
    const r = await list('user/Communication.r', TENANT_A);
    expect(r.status).toBe(200);
    expect(r.body.entries.some((e: { id?: string }) => e.id === 'sys-tag-inst-cat')).toBe(false);
  });

  // ── Minor（退修2輪）：?status=preparation 與 Part B 已發布濾鏡互動——機構翻不出系統草稿 ──
  it('機構帶 ?status=preparation 不得翻出系統草稿（Part B 只回已發布，先濾於 statusFilter）', async () => {
    const sys = await create(body({ category: 'system', title: '未發布草稿' }), 'sdraft', SYS_SCOPE, ANNOUNCEMENT_SYSTEM_TENANT);
    const sysId = sys.body.resource.id;
    const r = await list('user/Communication.r', TENANT_A, '?status=preparation');
    expect(r.status).toBe(200);
    expect(r.body.entries.some((e: { id?: string }) => e.id === sysId)).toBe(false);
  });

  // ── dependency：malformed Bundle → 503 ──
  it('上游回應非合法 Bundle → 503（不假綠）', async () => {
    store.search = (async () => ({ resourceType: 'OperationOutcome' })) as unknown as typeof store.search;
    const r = await list('user/Communication.r', TENANT_A);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('LTCS-ANNOUNCEMENT-503-MALFORMED-BUNDLE');
  });
});
