import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { estimateCharge } from '../src/charge-item/charge-estimate';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * 月帳單唯讀試算（第1包 照顧及專業）。用官方值（CMS 月額/部分負擔/外籍30%＋66碼單價）算範例帳單驗算法。
 * 🔴 僅試算顯示，端點不送件/不申報/不寫入。
 */
describe('estimateCharge 單元（注入官方值算範例帳單）', () => {
  it('範例：CMS4 一般戶 BA01×10 → 金額2600、額度內16%自付、剩餘額度', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'BA01', quantity: 10 }] });
    expect(r.monthlyQuota).toBe(18580); // CMS4 月額
    expect(r.copayRatio).toBeCloseTo(0.16, 5); // 一般戶
    expect(r.totalUsage).toBe(2600); // 10 × 260
    expect(r.coveredByQuota).toBe(2600);
    expect(r.overQuota).toBe(0);
    expect(r.copayOnCovered).toBeCloseTo(416, 2); // 2600 × 16%
    expect(r.patientPayable).toBeCloseTo(416, 2);
    expect(r.quotaRemaining).toBe(15980); // 18580 - 2600
  });

  it('超額：CMS2 一般戶 BA09×5＝11000 > 月額10020 → 超額980 全額自費', () => {
    const r = estimateCharge({ cmsLevel: 2, householdType: 'general', lines: [{ code: 'BA09', quantity: 5 }] });
    expect(r.monthlyQuota).toBe(10020);
    expect(r.totalUsage).toBe(11000); // 5 × 2200
    expect(r.coveredByQuota).toBe(10020);
    expect(r.overQuota).toBe(980); // 11000 - 10020
    expect(r.copayOnCovered).toBeCloseTo(1603.2, 2); // 10020 × 16%
    expect(r.patientPayable).toBeCloseTo(2583.2, 2); // 1603.2 + 980
    expect(r.quotaRemaining).toBe(0);
  });

  it('低收戶 0% 部分負擔：額度內自付為 0', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'low-income', lines: [{ code: 'BA01', quantity: 10 }] });
    expect(r.copayRatio).toBe(0);
    expect(r.copayOnCovered).toBe(0);
    expect(r.patientPayable).toBe(0);
  });

  it('外籍看護家庭：第1包額度降 30%，且 BA 碼不納入額度（限非BA）→ BA 全額自費', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', foreignCaregiver: true, lines: [{ code: 'BA01', quantity: 10 }] });
    expect(r.monthlyQuota).toBe(5574); // 18580 × 30%
    expect(r.lines[0].quotaEligible).toBe(false); // BA 碼對外籍家庭不納入額度
    expect(r.quotaEligibleUsage).toBe(0);
    expect(r.nonEligibleSelfPay).toBe(2600);
    expect(r.coveredByQuota).toBe(0);
    expect(r.patientPayable).toBe(2600); // BA 全額自費
    expect(r.quotaRemaining).toBe(5574);
  });

  it('外籍看護家庭：非 BA 碼仍可用 30% 額度（CA08×1＝6000 > 5574 → 超額426）', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', foreignCaregiver: true, lines: [{ code: 'CA08', quantity: 1 }] });
    expect(r.monthlyQuota).toBe(5574);
    expect(r.lines[0].quotaEligible).toBe(true);
    expect(r.coveredByQuota).toBe(5574);
    expect(r.overQuota).toBe(426); // 6000 - 5574
    expect(r.copayOnCovered).toBeCloseTo(891.84, 2); // 5574 × 16%
    expect(r.patientPayable).toBeCloseTo(1317.84, 2); // 891.84 + 426
  });

  it('原民離島價、查無碼不臆造', () => {
    const island = estimateCharge({ cmsLevel: 4, householdType: 'general', remoteIsland: true, lines: [{ code: 'BA01', quantity: 1 }] });
    expect(island.lines[0].unitPrice).toBe(310); // BA01 原民離島價
    const unknown = estimateCharge({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'ZZ99', quantity: 3 }] });
    expect(unknown.lines[0].priceFound).toBe(false);
    expect(unknown.lines[0].lineGross).toBe(0); // 不臆造
    expect(unknown.unknownCodes).toEqual(['ZZ99']);
  });

  it('試算免責聲明：明標非正式申報、不對外送件', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'BA01', quantity: 1 }] });
    expect(r.disclaimer).toContain('試算');
    expect(r.disclaimer).toContain('非正式申報');
    expect(r.disclaimer).toContain('不對外送件');
  });
});

describe('POST /billing/estimate 端點（唯讀試算）', () => {
  let app: INestApplication;
  beforeEach(async () => {
    const store = new FakeFhirStore(false, []);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterEach(async () => app?.close());

  const token = (scope = 'user/ChargeItem.r') => mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });
  const post = (body: object, scope?: string) =>
    request(app.getHttpServer()).post('/billing/estimate').set({ Authorization: `Bearer ${token(scope)}` }).send(body);

  it('200：回試算帳單＋免責聲明', async () => {
    const r = await post({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'BA01', quantity: 10 }] });
    expect(r.status).toBe(200);
    expect(r.body.patientPayable).toBeCloseTo(416, 2);
    expect(r.body.disclaimer).toContain('非正式申報');
  });

  it('deny：缺 ChargeItem.r → 403', async () => {
    expect((await post({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'BA01', quantity: 1 }] }, 'user/Observation.r')).status).toBe(403);
  });

  it('硬擋：CMS 非 2-8 / 戶別白名單外 / 空清單 / 次數非正整數 → 400', async () => {
    expect((await post({ cmsLevel: 1, householdType: 'general', lines: [{ code: 'BA01', quantity: 1 }] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'vip', lines: [{ code: 'BA01', quantity: 1 }] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'general', lines: [] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'general', lines: [{ code: 'BA01', quantity: 0 }] })).status).toBe(400);
  });
});
