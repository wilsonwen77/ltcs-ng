import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { TenantModule } from '../src/tenant/tenant.module';
import { DeidModule } from '../src/deid/deid.module';
import { FhirModule } from '../src/fhir/fhir.module';
import { CareGoalController } from '../src/care-goal/caregoal.controller';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CHARGE_CODE_PRICES } from '../src/charge-item/charge-codes-official';
import {
  buildCareGoalActivityDefinition,
  CARE_GOAL_IDEMPOTENCY_SYSTEM,
  CARE_GOAL_SEGMENT_URLS,
  isValidBenefitCode,
  LTC_BENEFIT_CODE_SYSTEM,
  VALID_BENEFIT_CODES,
} from '../src/care-goal/caregoal.definition';
import { FakeFhirStore, mintToken, SEED, TENANT_A, TENANT_SYSTEM } from './fixtures';

/**
 * CR-10 Lane-G 照顧服務計畫「預設值主檔」驗收（G1–G5）。
 * 主檔＝服務給付碼 → 照顧目標/照護服務執行計劃/評值（FHIR ActivityDefinition）。
 * 🔴 零金額、🔴 合法碼只讀引用既有 66 碼、🟠 官方逐字預設文字＝residual（結構可填、可空）。
 */

// ───────────────────────────────────────────────────────────────────────────
// G1 / G4：資源建構純函式＋碼驗證引用既有碼表＋零金額（免起 app）
// ───────────────────────────────────────────────────────────────────────────
describe('CR-10 G1/G4 care-goal 主檔結構＋既有碼表引用＋零金額（純函式）', () => {
  const built = buildCareGoalActivityDefinition({
    benefitCode: 'BA01',
    careGoal: '協助身體基本衛生與清潔',
    executionPlan: '',
    evaluation: '',
    idempotencyKey: 'cg-unit-1',
  });

  it('G1 FHIR ActivityDefinition 外形：碼＋三段預設文字欄位（extension 錨點）', () => {
    expect(built.resourceType).toBe('ActivityDefinition');
    expect(built.status).toBe('active');
    const code = built.code as { coding: Array<{ system: string; code: string }> };
    expect(code.coding[0]).toMatchObject({ system: LTC_BENEFIT_CODE_SYSTEM, code: 'BA01' });
    // 三段結構：照顧目標/執行計劃/評值 各一 extension 錨點（內容可空＝待機構填）。
    const ext = built.extension as Array<{ url: string; valueString: string }>;
    expect(ext.map((e) => e.url)).toEqual([
      CARE_GOAL_SEGMENT_URLS.careGoal,
      CARE_GOAL_SEGMENT_URLS.executionPlan,
      CARE_GOAL_SEGMENT_URLS.evaluation,
    ]);
    expect(ext[0].valueString).toBe('協助身體基本衛生與清潔');
    expect(ext[1].valueString).toBe(''); // 執行計劃留空＝待機構填（residual 不臆造）
  });

  it('G4 合法碼驗證＝只讀引用既有 CHARGE_CODE_PRICES（不複製碼表）', () => {
    // 集合大小＝既有碼表碼數（證明由既有碼表衍生、非自建碼表）。
    expect(VALID_BENEFIT_CODES.size).toBe(CHARGE_CODE_PRICES.length);
    expect(VALID_BENEFIT_CODES.size).toBe(69); // CR-10 B：擴碼 66→69（append CA07/CB02/CC01）
    expect(isValidBenefitCode('BA01')).toBe(true);
    expect(isValidBenefitCode('AA01')).toBe(true);
    expect(isValidBenefitCode('ZZ99')).toBe(false); // 不在既有碼表
    expect(isValidBenefitCode('bogus')).toBe(false);
  });

  it('🔴 G4 零金額：主檔序列化不含任何金額/費率欄位（紅線）', () => {
    expect(built).not.toHaveProperty('unitPrice');
    expect(built).not.toHaveProperty('priceOverride');
    expect(built).not.toHaveProperty('amount');
    // 整份序列化不得出現金額/費率/額度欄位或原民離島價鍵（不複製既有碼表金額欄）。
    const json = JSON.stringify(built);
    expect(json).not.toMatch(/unitPrice|remoteIslandPrice|amount|priceOverride|費率|額度|部分負擔/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// G2 / G3 / G5：端點 allow（租戶隔離＋Idempotency＋readback）＋ deny（非法碼/缺必填）
// ───────────────────────────────────────────────────────────────────────────
describe('CR-10 G2/G3 care-goal 主檔端點（allow/deny/冪等/readback）', () => {
  let app: INestApplication;
  let store: FakeFhirStore;

  // 主檔＝機構級：user-level ActivityDefinition 讀/建。
  const token = (scope = 'user/ActivityDefinition.cr') =>
    mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
  const body = (overrides: Record<string, unknown> = {}) => ({
    benefitCode: 'BA01',
    careGoal: '協助身體基本衛生與清潔',
    ...overrides,
  });

  beforeEach(async () => {
    store = new FakeFhirStore(false, SEED);
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule, TenantModule, DeidModule, FhirModule],
      controllers: [CareGoalController],
    })
      .overrideProvider(FHIR_CLIENT)
      .useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => app?.close());

  const submit = (payload: Record<string, unknown> = body(), idemKey = 'cg-1', scope?: string) =>
    request(app.getHttpServer())
      .post('/care-goals')
      .set({ Authorization: `Bearer ${token(scope)}`, 'Idempotency-Key': idemKey })
      .send(payload);

  it('G2 allow：合法碼建立主檔→201；租戶標籤＋碼＋三段；同 key 重放→200 同一筆', async () => {
    const first = await submit();
    const replay = await submit();
    expect(first.status).toBe(201);
    expect(first.body.resource.resourceType).toBe('ActivityDefinition');
    expect(first.body.resource.code.coding[0]).toMatchObject({ system: LTC_BENEFIT_CODE_SYSTEM, code: 'BA01' });
    // 租戶隔離：寫入管線蓋租戶標籤。
    expect(first.body.resource.meta.security.some((t: { system: string; code: string }) =>
      t.system === TENANT_SYSTEM && t.code === TENANT_A)).toBe(true);
    // Idempotency 重放：同 key → 200、同一 id（readback 一致）。
    expect(replay.status).toBe(200);
    expect(replay.body.resource.id).toBe(first.body.resource.id);
    // 冪等鍵確實下到 ifNoneExist（含租戶 _security）。
    expect(store.lastConditionalCreate?.ifNoneExist).toContain(CARE_GOAL_IDEMPOTENCY_SYSTEM);
    expect(store.lastConditionalCreate?.ifNoneExist).toContain('_security=');
  });

  it('🔴 G4 allow 回應零金額：建立的主檔不含任何金額欄位', async () => {
    const r = await submit();
    expect(r.status).toBe(201);
    // 實測斷言：回應物件不含任一金額欄位（unitPrice/remoteIslandPrice/amount/priceOverride）。
    expect(r.body.resource.unitPrice).toBeUndefined();
    expect(r.body.resource.remoteIslandPrice).toBeUndefined();
    expect(r.body.resource.amount).toBeUndefined();
    expect(r.body.resource.priceOverride).toBeUndefined();
    expect(JSON.stringify(r.body.resource)).not.toMatch(/unitPrice|remoteIslandPrice|amount|priceOverride|費率|額度/);
  });

  it('G3 deny：非法碼（不在既有碼表）→400；格式非法碼→400；空碼→400', async () => {
    expect((await submit(body({ benefitCode: 'ZZ99' }), 'd-unknown')).status).toBe(400); // 不在碼表
    expect((await submit(body({ benefitCode: 'BA-01' }), 'd-sym')).status).toBe(400); // 格式含符號
    expect((await submit(body({ benefitCode: '' }), 'd-empty')).status).toBe(400); // 空碼
  });

  it('G3 deny：缺必填照顧目標→400；缺 Idempotency-Key→400', async () => {
    expect((await submit(body({ careGoal: '' }), 'd-nogoal')).status).toBe(400);
    const noKey = await request(app.getHttpServer())
      .post('/care-goals')
      .set({ Authorization: `Bearer ${token()}` })
      .send(body());
    expect(noKey.status).toBe(400);
  });

  it('G3 deny：缺 ActivityDefinition.c 或 .r → 403', async () => {
    expect((await submit(body(), 'dn-1', 'user/ActivityDefinition.r')).status).toBe(403); // 缺 .c
    expect((await submit(body(), 'dn-2', 'user/Patient.cr')).status).toBe(403); // 缺 ActivityDefinition 權
  });

  it('G2 選填三段可空：只填照顧目標亦可建（執行計劃/評值＝待機構填）', async () => {
    const r = await submit(body({ benefitCode: 'AA01' }), 'cg-partial');
    expect(r.status).toBe(201);
    const ext = r.body.resource.extension as Array<{ url: string; valueString: string }>;
    expect(ext.find((e) => e.url === CARE_GOAL_SEGMENT_URLS.executionPlan)?.valueString).toBe('');
  });
});
