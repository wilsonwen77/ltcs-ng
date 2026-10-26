import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { AuthzCode } from '../src/common/authz-error';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * 照顧計畫原子交易端點驗收 (worker-b)：POST /careplan/case → transaction Bundle 原子建立
 * CarePlan+Goal+Task+CareTeam(urn 內部參照連結)，全成或全不成。鏡像 /intake/case 安全層。
 */
async function makeApp(): Promise<{ app: INestApplication; store: FakeFhirStore }> {
  const store = new FakeFhirStore(false, []);
  const m = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(FHIR_CLIENT).useValue(store).compile();
  const app = m.createNestApplication();
  await app.init();
  return { app, store };
}

const supA = () => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope: 'user/*.cruds' } });
const famA = (patient: string) => mintToken({ tenant: TENANT_A, role: 'family', patient, overrides: { scope: 'patient/*.cruds' } });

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
    const s2 = new FakeFhirStore(false, []);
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

  it('🔴 安全活證(Codex cp)：location-only 回應不繞過授權——讀回 CarePlan + tenant enforce 後才回 id', async () => {
    const s2 = new FakeFhirStore(false, []);
    s2.transactionLocationOnly = true; // 回應僅 location、無 inline resource
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', title: 'loc', goals: ['g'] });
    expect([200, 201]).toContain(r.status); // 讀回+enforce 本租戶通過
    expect(r.body.carePlanId).toBeTruthy();
    await app2.close();
  });

  it('🔴 安全活證(Codex cp3)：交易回應 location 指不存在/他人 CarePlan → 讀回型別/ id 不符 → 503、不外送 id', async () => {
    const s2 = new FakeFhirStore(false, []);
    // 注入異常回應：僅 location 指向未建之 CarePlan(模擬 location 夾帶他人 id)。
    s2.transactionResponseOverride = {
      resourceType: 'Bundle', type: 'transaction-response',
      entry: [{ response: { status: '201 Created', location: 'CarePlan/tenant-B-secret-cp' } }],
    } as any;
    const m = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FHIR_CLIENT).useValue(s2).compile();
    const app2 = m.createNestApplication();
    await app2.init();
    const r = await request(app2.getHttpServer()).post('/careplan/case')
      .set({ Authorization: `Bearer ${supA()}` }).send({ caseId: 'pat-A1', title: 'x', goals: ['g'] });
    expect(r.status).toBe(503); // 讀回 not-found/型別不符 → fail-closed，不信 location
    expect(r.body.carePlanId).toBeUndefined();
    await app2.close();
  });

  it('allow：patient-scope + location-only 綁本 launch patient → 讀回+雙驗 201(未誤殺)', async () => {
    const s2 = new FakeFhirStore(false, []);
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

  it('無冪等(規格僅原子)：重送建立新 CarePlan(各自獨立、皆原子)', async () => {
    const b = { caseId: 'pat-A1', title: '計畫', goals: ['g'] };
    const r1 = await post(supA(), b);
    const r2 = await post(supA(), b);
    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect(r1.body.carePlanId).not.toBe(r2.body.carePlanId); // 無冪等→各自新建(殘留:需冪等另增量)
  });
});
