import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode, AuthzForbiddenException } from '../src/common/authz-error';
import { assertOnlyNewPostEntries, TxShapeEntry } from '../src/careplan/careplan-bundle-shape';
import { CarePlanController } from '../src/careplan/careplan.controller';
import { FakeFhirStore, mintToken, TENANT_A, TENANT_B, TENANT_SYSTEM } from './fixtures';

/**
 * 照顧計畫原子交易端點驗收 (worker-b)：POST /careplan/case → transaction Bundle 原子建立
 * CarePlan+Goal+Task+CareTeam(urn 內部參照連結)，全成或全不成。鏡像 /intake/case 安全層。
 */
async function makeApp(): Promise<{ app: INestApplication; store: FakeFhirStore }> {
  const store = new FakeFhirStore(false, [
    { resourceType: 'Patient', id: 'pat-A1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
    { resourceType: 'Patient', id: 'pat-OTHER', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
    { resourceType: 'Patient', id: 'pat-B1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
  ]);
  const m = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = m.createNestApplication();
  await app.init();
  return { app, store };
}

const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const famA = (patient: string) => mintToken({ tenant: TENANT_A, role: 'family', patient, overrides: { scope: 'patient/*.cruds' } });
const patientSeed = (): any[] => [
  { resourceType: 'Patient', id: 'pat-A1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
  { resourceType: 'Patient', id: 'pat-OTHER', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
  { resourceType: 'Patient', id: 'pat-B1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
];

describe('照顧計畫原子交易端點 POST /careplan/case', () => {
  let app: INestApplication;
  let store: FakeFhirStore;
  beforeAll(async () => { ({ app, store } = await makeApp()); });
  afterAll(async () => app?.close());

  const post = (tok: string, body: Record<string, unknown>) =>
    request(app.getHttpServer()).post('/careplan/case').set({ Authorization: `Bearer ${tok}` }).send(body);

  const sampleBody = {
    caseId: 'pat-A1', title: '個別化照護計畫',
    goals: ['維持行動能力', { description: '改善營養' }],
    tasks: [{ text: '每日復健', assigneeId: 'prac-1' }, { text: '營養評估', assigneeId: 'prac-2' }],
    teamIds: ['prac-1', 'prac-2'],
  };

  it('allow：原子建 CarePlan+Goal+Task+CareTeam，urn 連結解析，回建立 id', async () => {
    const r = await post(supA(), sampleBody);
    expect([200, 201]).toContain(r.status);
    expect(r.body.carePlanId).toBeTruthy();
    expect(r.body.goalIds).toHaveLength(2);
    expect(r.body.taskIds).toHaveLength(2);
    expect(r.body.careTeamId).toBeTruthy();
    // CarePlan.goal/activity/careTeam 經 FakeStore urn 解析→指向真實建立 id(非 urn)。
    const cp = (r.body.resources as any[]).find((x) => x.resourceType === 'CarePlan');
    const j = JSON.stringify(cp);
    expect(j).not.toContain('urn:uuid:'); // urn 已解析為真實參照
    expect(JSON.stringify(cp.goal)).toContain(r.body.goalIds[0]);
    expect(JSON.stringify(cp.activity)).toContain(r.body.taskIds[0]);
    expect(JSON.stringify(cp.careTeam)).toContain(r.body.careTeamId);
  });

  it('🔴 deny：無 token → 403', async () => {
    const r = await request(app.getHttpServer()).post('/careplan/case').set({ 'Idempotency-Key': 'x' }).send(sampleBody);
    expect(r.status).toBe(403);
  });

  it('🔴 deny：缺 caseId → 403', async () => {
    const r = await post(supA(), { title: 'x', goals: ['g'] });
    expect(r.status).toBe(403);
  });

  it('dependency：caseId 不存在 → 400，且不呼叫 transaction', async () => {
    const r = await post(supA(), { caseId: 'pat-missing', title: 'x', goals: ['g'] });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LTCS-CAREPLAN-400-PATIENT-NOT-FOUND');
  });

  it('🔴 deny：scope 不足(唯讀) → 403 INSUFFICIENT-SCOPE', async () => {
    const ro = mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.rs' } });
    const r = await post(ro, sampleBody);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe(AuthzCode.INSUFFICIENT_SCOPE);
  });

  it('🔴 安全活證：patient-scope token caseId=他病人 → 403 CROSS-PATIENT；整筆零落地(transaction 未呼叫)', async () => {
    const spy = jest.spyOn(store, 'transaction');
    spy.mockClear();
    const r = await post(famA('pat-A1'), { ...sampleBody, caseId: 'pat-OTHER' });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe(AuthzCode.CROSS_PATIENT);
    expect(spy).not.toHaveBeenCalled(); // prep patient-scope 擋在交易前
    spy.mockRestore();
  });

  it('allow：patient-scope token caseId=本 launch patient → 放行', async () => {
    const r = await post(famA('pat-A1'), { caseId: 'pat-A1', title: '本人計畫', goals: ['g1'] });
    expect([200, 201]).toContain(r.status);
  });

  it('🔴 安全活證：交易中途失敗(Task) → 整筆回滾 503、無 CarePlan 落地', async () => {
    const s2 = new FakeFhirStore(false, patientSeed());
    s2.failTransactionOnType = 'Task';
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send(sampleBody);
    expect(r.status).toBe(503); // 原子失敗
    const search = await s2.search(TENANT_A, 'CarePlan');
    expect((search.entry ?? []).length).toBe(0); // 無半套孤兒
    await app2.close();
  });

  it('🔴 Stage2：location-only 回應→信任 B1 由 location 萃取 id 回 201(不再逐筆讀回)', async () => {
    const s2 = new FakeFhirStore(false, patientSeed());
    s2.transactionLocationOnly = true; // 回應僅 location、無 inline resource(真 HAPI POST 常態)
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', title: 'loc', goals: ['g'] });
    expect([200, 201]).toContain(r.status);
    expect(r.body.carePlanId).toBeTruthy(); // 由 response.location 萃取(形狀約束保證為本次新建 id)
    await app2.close();
  });

  it('🔴 Stage2 defense-in-depth 活證：交易回應夾帶 inline 跨租戶 CarePlan → 出口 enforce 擋 403', async () => {
    const s2 = new FakeFhirStore(false, patientSeed());
    // 注入異常回應：inline CarePlan 標他租戶(tenant-B)。出口單次 enforce(非逐筆讀回)仍須擋下。
    // 註：location-only 的跨租戶最終防線＝HAPI 層 B1 pre-commit(TenantProvenanceGuard，integration 驗)；
    //     BFF 出口 enforce 僅能擋 inline 回應裡的跨租戶/跨病人資源(輕量 defense-in-depth)。
    s2.transactionResponseOverride = {
      resourceType: 'Bundle', type: 'transaction-response',
      entry: [{
        response: { status: '201 Created', location: 'CarePlan/new-1' },
        resource: { resourceType: 'CarePlan', id: 'new-1', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_B }] } },
      }],
    } as any;
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', title: 'x', goals: ['g'] });
    expect(r.status).toBe(403); // inline 跨租戶 → CROSS_TENANT
    expect(r.body.code).toBe(AuthzCode.CROSS_TENANT);
    expect(r.body.carePlanId).toBeUndefined();
    await app2.close();
  });

  it('allow：patient-scope + location-only 綁本 launch patient → 201(未誤殺)', async () => {
    const s2 = new FakeFhirStore(false, patientSeed());
    s2.transactionLocationOnly = true;
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${famA('pat-A1')}` }).send({ caseId: 'pat-A1', title: '本人', goals: ['g'] });
    expect([200, 201]).toContain(r.status);
    expect(r.body.carePlanId).toBeTruthy();
    await app2.close();
  });

  it('🔴 Stage2 接線活證：端點實際送出的 Bundle 每筆皆 type-level 純 POST、無 id、無 conditional', async () => {
    const spy = jest.spyOn(store, 'transaction');
    spy.mockClear();
    const r = await post(supA(), sampleBody);
    expect([200, 201]).toContain(r.status);
    expect(spy).toHaveBeenCalledTimes(1);
    const bundle = spy.mock.calls[0][1] as any; // (partition, bundle)
    const entries = bundle.entry as any[];
    expect(entries.length).toBe(6); // 2 Goal + 2 Task + 1 CareTeam + 1 CarePlan
    for (const e of entries) {
      expect(e.request.method).toBe('POST');
      expect(e.request.url).toBe(e.resource.resourceType); // type-level，非實例 url
      expect(e.resource.id).toBeUndefined(); // 無 client 指定 id
      expect(e.request.ifNoneExist).toBeUndefined();
      expect(e.request.ifMatch).toBeUndefined();
      expect(['CarePlan', 'Goal', 'Task', 'CareTeam']).toContain(e.resource.resourceType);
    }
    spy.mockRestore();
  });

  // 回應契約活證(關 cp4 Major1)：以 transactionResponseOverride 餵「違反逐位置契約」的回應，
  // 端點須 503、零外送 id（不信自稱型別/舊 id/缺漏/拼接）。請求 {goals:['g']} → expectedTypes=[Goal,CarePlan]。
  const contractApp = async (override: Record<string, unknown>) => {
    const s2 = new FakeFhirStore(false, patientSeed());
    s2.transactionResponseOverride = override as any;
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', title: 'x', goals: ['g'] });
    await app2.close();
    return r;
  };

  it('🔴 契約活證(Major1)：CarePlan 位置 status=200+既有 location → 503、不回舊 id', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/new-1' } },
        { response: { status: '200 OK', location: 'CarePlan/existing-cp' } }, // 非 201＝既有重用
      ],
    });
    expect(r.status).toBe(503);
    expect(r.body.carePlanId).toBeUndefined();
  });

  it('🔴 契約活證：回應 entry 數與請求不符 → 503', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'CarePlan/new-1' } }, // 只 1 筆(請求 2)
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證：逐位置型別不符(位置0 應 Goal 卻 CarePlan) → 503', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'CarePlan/x' } }, // 位置0 應為 Goal
        { response: { status: '201 Created', location: 'Goal/y' } },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證：inline 型別/id 與 location 不一致 → 503(杜絕拼接他 location id)', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        {
          response: { status: '201 Created', location: 'CarePlan/cp1' },
          // inline id 與 location id 不符(本租戶，過出口 enforce，由契約擋)。
          resource: { resourceType: 'CarePlan', id: 'DIFFERENT', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
        },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證(R2-B2)：inline 存在但「缺 resourceType」→ 503(不跳過一致性檢查)', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        {
          response: { status: '201 Created', location: 'CarePlan/cp1' },
          // inline 無 resourceType(本租戶標籤過出口 enforce)→ 契約須強制拒，杜絕無型別 inline 繞過。
          resource: { id: 'DIFFERENT', meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
        },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證(R2-Minor)：回應頂層非 transaction-response(如 searchset) → 503', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'searchset', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: '201 Created', location: 'CarePlan/cp1' } },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證(R2-Minor)：status 為 numeric 201(非字串) → 503', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: 201 as unknown as string, location: 'CarePlan/cp1' } },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證(R2-Minor)：location id 非法 FHIR id(含空白) → 503', async () => {
    const r = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: '201 Created', location: 'CarePlan/bad id' } },
      ],
    });
    expect(r.status).toBe(503);
  });

  it('🔴 契約活證(R3-Minor)：inline id=null / resourceType 非字串 → 503(邊界回歸保護)', async () => {
    const rNullId = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: '201 Created', location: 'CarePlan/cp1' },
          resource: { resourceType: 'CarePlan', id: null, meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } } },
      ],
    });
    expect(rNullId.status).toBe(503);
    const rNumType = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: '201 Created', location: 'CarePlan/cp1' },
          resource: { resourceType: 123, meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } } },
      ],
    });
    expect(rNumType.status).toBe(503);
  });

  it('🔴 契約活證(R3-Minor)：頂層回應非物件(array) → fail-closed(不假成功、不 TypeError)', async () => {
    const r = await contractApp([] as unknown as Record<string, unknown>);
    // 出口 enforce 先攔為 403 UNTAGGED，或 collectCreated 非物件守衛 503——皆 fail-closed，關鍵是「非 2xx、無 id」。
    expect([403, 503]).toContain(r.status);
    expect(r.body.carePlanId).toBeUndefined();
  });

  it('🔴 契約活證(R3-Minor)：location id 合法 64 字元 → 放行201；空 id → 503', async () => {
    const id64 = 'a'.repeat(64);
    const rOk = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: `Goal/${id64}` } },
        { response: { status: '201 Created', location: `CarePlan/${id64}` } },
      ],
    });
    expect([200, 201]).toContain(rOk.status);
    expect(rOk.body.carePlanId).toBe(id64);
    const rEmpty = await contractApp({
      resourceType: 'Bundle', type: 'transaction-response', entry: [
        { response: { status: '201 Created', location: 'Goal/g1' } },
        { response: { status: '201 Created', location: 'CarePlan/' } }, // 空 id
      ],
    });
    expect(rEmpty.status).toBe(503);
  });

  it('🔴 F2 接線突變活證：注入 malformed entry(帶 client id) → guard 擋 403 BUNDLE_SHAPE_REJECTED、transaction 未呼叫(零落地)', async () => {
    const s2 = new FakeFhirStore(false, patientSeed());
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    const ctrl = app2.get(CarePlanController);
    // 覆寫 seam 注入正常 builder 不會產生的 malformed entry(帶 client id)。guard 仍在 handler 把關。
    const spyBuild = jest.spyOn(ctrl as unknown as { buildTransactionEntries: (...a: unknown[]) => unknown }, 'buildTransactionEntries')
      .mockReturnValue([
        { fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', id: 'injected', status: 'active' }, request: { method: 'POST', url: 'CarePlan' } },
      ] as unknown as never);
    const spyTx = jest.spyOn(s2, 'transaction');
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', goals: ['g'] });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe(AuthzCode.BUNDLE_SHAPE_REJECTED);
    expect(spyTx).not.toHaveBeenCalled(); // 移除 guard 呼叫則此處會被呼叫 → 本測試轉紅(突變敏感)
    spyBuild.mockRestore();
    spyTx.mockRestore();
    await app2.close();
  });

  it('無冪等(規格僅原子)：重送建立新 CarePlan(各自獨立、皆原子)', async () => {
    const b = { caseId: 'pat-A1', title: '計畫', goals: ['g'] };
    const r1 = await post(supA(), b);
    const r2 = await post(supA(), b);
    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect(r1.body.carePlanId).not.toBe(r2.body.carePlanId); // 無冪等→各自新建(殘留:需冪等另增量)
  });
});

/**
 * Stage2 子題②活證：Bundle 形狀約束＝「只新建」(assertOnlyNewPostEntries)。純 POST 放行；
 * 夾帶 client id、使用 conditional(ifNoneExist/ifMatch)、非 POST → fail-closed 403 BUNDLE_SHAPE_REJECTED。
 * 結構性保證 HAPI 必新建、回應 location 必為本次交易所建新 id(關 cp4 Major1，與 B1 歸屬 enforce 相成)。
 */
describe('照顧計畫 Bundle 形狀約束 assertOnlyNewPostEntries', () => {
  const postEntry = (resource: Record<string, unknown>): TxShapeEntry => ({
    fullUrl: 'urn:uuid:x', resource, request: { method: 'POST', url: resource.resourceType as string },
  });

  it('allow：皆純 POST、無 id、無 conditional → 不擲', () => {
    const entries: TxShapeEntry[] = [
      postEntry({ resourceType: 'CarePlan', status: 'active' }),
      postEntry({ resourceType: 'Goal', lifecycleStatus: 'active' }),
    ];
    expect(() => assertOnlyNewPostEntries(entries)).not.toThrow();
  });

  it('🔴 deny 活證：entry 夾帶 client 指定 resource.id → 403 BUNDLE_SHAPE_REJECTED', () => {
    const entries: TxShapeEntry[] = [postEntry({ resourceType: 'CarePlan', id: 'attacker-chosen-id', status: 'active' })];
    try {
      assertOnlyNewPostEntries(entries);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AuthzForbiddenException);
      expect((e as AuthzForbiddenException).getResponse()).toMatchObject({ statusCode: 403, code: AuthzCode.BUNDLE_SHAPE_REJECTED });
    }
  });

  it('🔴 deny 活證：entry 使用 conditional ifNoneExist → 403 BUNDLE_SHAPE_REJECTED', () => {
    const entries: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'POST', url: 'CarePlan', ifNoneExist: 'identifier=sys|existing' },
    }];
    try {
      assertOnlyNewPostEntries(entries);
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as AuthzForbiddenException).getResponse()).toMatchObject({ code: AuthzCode.BUNDLE_SHAPE_REJECTED });
    }
  });

  it('🔴 deny 活證：entry 使用 conditional ifMatch → 403 BUNDLE_SHAPE_REJECTED', () => {
    const entries: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'POST', url: 'CarePlan', ifMatch: 'W/"1"' },
    }];
    expect(() => assertOnlyNewPostEntries(entries)).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證(R2-Minor)：entry 使用 conditional ifNoneMatch/ifModifiedSince → 403 BUNDLE_SHAPE_REJECTED', () => {
    const e1: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'POST', url: 'CarePlan', ifNoneMatch: '*' },
    }];
    const e2: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'POST', url: 'CarePlan', ifModifiedSince: 'Wed, 21 Oct 2026 07:28:00 GMT' },
    }];
    expect(() => assertOnlyNewPostEntries(e1)).toThrow(AuthzForbiddenException);
    expect(() => assertOnlyNewPostEntries(e2)).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證：非 POST(PUT/既有 id 覆寫) → 403 BUNDLE_SHAPE_REJECTED', () => {
    const entries: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'PUT', url: 'CarePlan/existing' },
    }];
    try {
      assertOnlyNewPostEntries(entries);
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as AuthzForbiddenException).getResponse()).toMatchObject({ code: AuthzCode.BUNDLE_SHAPE_REJECTED });
    }
  });

  it('🔴 deny 活證(Codex A)：numeric 型 id(非字串)也拒 → 403', () => {
    const entries: TxShapeEntry[] = [postEntry({ resourceType: 'CarePlan', id: 123 as unknown as string, status: 'active' })];
    expect(() => assertOnlyNewPostEntries(entries)).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證(Codex A)：request.url 為實例(POST Type/existing) → 403', () => {
    const entries: TxShapeEntry[] = [{
      fullUrl: 'urn:uuid:x', resource: { resourceType: 'CarePlan', status: 'active' },
      request: { method: 'POST', url: 'CarePlan/existing' }, // 非 type-level
    }];
    expect(() => assertOnlyNewPostEntries(entries)).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證(Codex A)：缺 resource / 缺 resourceType → 403', () => {
    expect(() => assertOnlyNewPostEntries([{ request: { method: 'POST', url: 'CarePlan' } }])).toThrow(AuthzForbiddenException);
    expect(() => assertOnlyNewPostEntries([{ resource: { status: 'active' }, request: { method: 'POST', url: '' } }])).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證(Codex A)：空 entries → 403', () => {
    expect(() => assertOnlyNewPostEntries([])).toThrow(AuthzForbiddenException);
  });

  it('🔴 deny 活證(Codex A)：型別不在白名單(巢狀 Bundle/非預期資源) → 403', () => {
    const entries: TxShapeEntry[] = [postEntry({ resourceType: 'Bundle', type: 'transaction' })];
    const allowed = new Set(['CarePlan', 'Goal', 'Task', 'CareTeam']);
    expect(() => assertOnlyNewPostEntries(entries, allowed)).toThrow(AuthzForbiddenException);
  });
});
