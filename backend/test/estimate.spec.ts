import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { estimateCharge } from '../src/charge-item/charge-estimate';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * 月帳單唯讀試算（第1包 照顧及專業）。用官方值算範例帳單驗算法；回應形狀對齊前端計價試算頁。
 * 🔴 僅試算顯示，不送件/不申報/不寫入。金額元整（Math.round 至元）。
 */
describe('estimateCharge 單元（注入官方值算範例帳單）', () => {
  it('前端範例：CMS4 一般戶 BA01×20 → 小計5200、月額18580、自付832、政府4368、剩餘13380', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 20 }] });
    expect(r.monthlyQuota).toBe(18580);
    expect(r.copayRatio).toBeCloseTo(0.16, 5);
    expect(r.lines[0]).toMatchObject({ code: 'BA01', quantity: 20, unitPrice: 260, subtotal: 5200, pending: false });
    expect(r.usedAmount).toBe(5200);
    expect(r.withinQuotaAmount).toBe(5200);
    expect(r.overQuotaAmount).toBe(0);
    expect(r.copayAmount).toBe(832); // round(5200 × 0.16)
    expect(r.govSubsidy).toBe(4368); // 5200 - 832
    expect(r.overQuotaSelfPay).toBe(0);
    expect(r.totalSelfPay).toBe(832);
    expect(r.remainingQuota).toBe(13380); // 18580 - 5200
    expect(r.effectiveFrom).toBe('2025-09-01');
  });

  it('超額：CMS2 一般戶 BA09×5＝11000 > 月額10020 → 超額980 全額自費', () => {
    const r = estimateCharge({ cmsLevel: 2, householdType: 'general', items: [{ code: 'BA09', quantity: 5 }] });
    expect(r.monthlyQuota).toBe(10020);
    expect(r.usedAmount).toBe(11000);
    expect(r.withinQuotaAmount).toBe(10020);
    expect(r.overQuotaAmount).toBe(980);
    expect(r.copayAmount).toBe(1603); // round(10020 × 0.16 = 1603.2)
    expect(r.overQuotaSelfPay).toBe(980);
    expect(r.totalSelfPay).toBe(2583); // 1603 + 980
    expect(r.remainingQuota).toBe(0);
  });

  it('低收戶 0%：額度內自付 0，政府全額給付額度內', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'low', items: [{ code: 'BA01', quantity: 10 }] });
    expect(r.copayRatio).toBe(0);
    expect(r.copayAmount).toBe(0);
    expect(r.govSubsidy).toBe(2600);
    expect(r.totalSelfPay).toBe(0);
  });

  it('中低收 5%：CMS4 BA01×10＝2600 → 自付130', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'middle-low', items: [{ code: 'BA01', quantity: 10 }] });
    expect(r.copayRatio).toBeCloseTo(0.05, 5);
    expect(r.copayAmount).toBe(130); // 2600 × 0.05
    expect(r.totalSelfPay).toBe(130);
  });

  it('外籍看護家庭：第1包額度降 30%，BA 碼不納入額度（限非BA）→ BA 全額自費', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', foreignCaregiver: true, items: [{ code: 'BA01', quantity: 10 }] });
    expect(r.monthlyQuota).toBe(5574); // 18580 × 30%
    expect(r.lines[0].quotaEligible).toBe(false);
    expect(r.quotaEligibleAmount).toBe(0);
    expect(r.nonEligibleSelfPay).toBe(2600);
    expect(r.withinQuotaAmount).toBe(0);
    expect(r.totalSelfPay).toBe(2600);
    expect(r.remainingQuota).toBe(5574);
  });

  it('外籍看護家庭：非 BA 碼仍可用 30% 額度（CA08×1＝6000 > 5574 → 超額426）', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', foreignCaregiver: true, items: [{ code: 'CA08', quantity: 1 }] });
    expect(r.monthlyQuota).toBe(5574);
    expect(r.lines[0].quotaEligible).toBe(true);
    expect(r.withinQuotaAmount).toBe(5574);
    expect(r.overQuotaAmount).toBe(426);
    expect(r.copayAmount).toBe(892); // round(5574 × 0.16 = 891.84)
    expect(r.totalSelfPay).toBe(1318); // 892 + 426
  });

  it('原民離島價、查無碼不臆造', () => {
    const island = estimateCharge({ cmsLevel: 4, householdType: 'general', remoteIsland: true, items: [{ code: 'BA01', quantity: 1 }] });
    expect(island.lines[0].unitPrice).toBe(310);
    const unknown = estimateCharge({ cmsLevel: 4, householdType: 'general', items: [{ code: 'ZZ99', quantity: 3 }] });
    expect(unknown.lines[0].pending).toBe(true);
    expect(unknown.lines[0].subtotal).toBe(0);
    expect(unknown.pending.unknownCodes).toEqual(['ZZ99']);
  });

  it('免責聲明＋來源：明標非正式申報、不對外送件', () => {
    const r = estimateCharge({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 1 }] });
    expect(r.disclaimer).toContain('試算');
    expect(r.disclaimer).toContain('非正式申報');
    expect(r.disclaimer).toContain('不對外送件');
    expect(r.source).toContain('L0070059');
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

  it('200：回試算帳單（對齊前端合約欄位）＋免責聲明', async () => {
    const r = await post({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 20 }] });
    expect(r.status).toBe(200);
    expect(r.body.totalSelfPay).toBe(832);
    expect(r.body.govSubsidy).toBe(4368);
    expect(r.body.remainingQuota).toBe(13380);
    expect(r.body.disclaimer).toContain('非正式申報');
  });

  it('deny：缺 ChargeItem.r → 403', async () => {
    expect((await post({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 1 }] }, 'user/Observation.r')).status).toBe(403);
  });

  it('硬擋：CMS 非 2-8 / 戶別白名單外 / 空清單 / 次數非正整數 → 400', async () => {
    expect((await post({ cmsLevel: 1, householdType: 'general', items: [{ code: 'BA01', quantity: 1 }] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'vip', items: [{ code: 'BA01', quantity: 1 }] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'general', items: [] })).status).toBe(400);
    expect((await post({ cmsLevel: 4, householdType: 'general', items: [{ code: 'BA01', quantity: 0 }] })).status).toBe(400);
  });
});
