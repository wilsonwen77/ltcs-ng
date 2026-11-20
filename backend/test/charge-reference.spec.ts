import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { FHIR_CLIENT } from '../src/fhir/fhir-client.service';
import { CHARGE_CODE_PRICES } from '../src/charge-item/charge-codes-official';
import { FakeFhirStore, mintToken, TENANT_A } from './fixtures';

/**
 * 規範即時查詢（唯讀）端點驗收。
 * 驗：無過濾全回、code/prefix 過濾、查無回空、來源註標示、唯讀（無寫入路由）、缺 scope 403。
 * 🔴 純唯讀顯示官方參考值，端點不計算/不扣額/不申報/不接受寫入。
 */
const token = (scope = 'user/ChargeItem.r') =>
  mintToken({ tenant: TENANT_A, role: 'supervisor', overrides: { scope } });

describe('ChargeReference（規範即時查詢，唯讀）endpoint', () => {
  let app: INestApplication;

  beforeEach(async () => {
    // charge-reference 不用 FHIR_CLIENT，但 AppModule 其他模組需要；以 Fake 覆蓋使 app 可開。
    const store = new FakeFhirStore(false, []);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FHIR_CLIENT).useValue(store)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterEach(async () => app?.close());

  const getCodes = (qs = '', scope?: string) =>
    request(app.getHttpServer()).get(`/charge-codes${qs}`).set({ Authorization: `Bearer ${token(scope)}` });
  const getRates = (scope?: string) =>
    request(app.getHttpServer()).get('/official-rates').set({ Authorization: `Bearer ${token(scope)}` });

  it('GET /charge-codes 無過濾：回全部碼＋單價＋原民離島價＋來源註', async () => {
    const r = await getCodes();
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(CHARGE_CODE_PRICES.length);
    expect(r.body.total).toBe(69); // 原 60 ＋ 異質審補錄 6 ＋ CR-10 B C系新碼 3（CA07/CB02/CC01）
    expect(r.body.source).toContain('官方參考值');
    expect(r.body.source).toContain('L0070059');
    expect(r.body.source).toContain('待'); // 待逐格視覺核對
    // pendingReview 僅剩真正待核 BB07；E 系碼已釐清為「格式不同、正確不納入」非 pending
    expect(r.body.pendingReview).toEqual(['BB07']);
    const sample = r.body.entries[0];
    expect(sample).toEqual(expect.objectContaining({
      code: expect.any(String), unitPrice: expect.any(Number), remoteIslandPrice: expect.any(Number),
    }));
  });

  it('?code 精確過濾（不分大小寫）→ 回單筆對應碼', async () => {
    const r = await getCodes('?code=ba01');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0]).toMatchObject({ code: 'BA01', unitPrice: 260, remoteIslandPrice: 310 });
  });

  it('異質審補錄碼可查（GA05 機構住宿喘息）', async () => {
    const r = await getCodes('?code=GA05');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.entries[0]).toMatchObject({ code: 'GA05', unitPrice: 2310, remoteIslandPrice: 2775 });
  });

  it('?prefix 前綴過濾（不分大小寫）→ 回同前綴全碼', async () => {
    const r = await getCodes('?prefix=ga');
    expect(r.status).toBe(200);
    expect(r.body.total).toBeGreaterThan(0);
    for (const e of r.body.entries) expect(e.code.startsWith('GA')).toBe(true);
    // 與來源資料同前綴碼數一致
    const expected = CHARGE_CODE_PRICES.filter((c) => c.code.toUpperCase().startsWith('GA')).length;
    expect(r.body.total).toBe(expected);
  });

  it('查無（不存在碼）→ 200 且 entries 空', async () => {
    const r = await getCodes('?code=ZZ99');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(0);
    expect(r.body.entries).toEqual([]);
  });

  it('GET /official-rates：回 CMS月額/喘息年度/輔具額度/部分負擔比率/外籍30%＋來源註＋pending', async () => {
    const r = await getRates();
    expect(r.status).toBe(200);
    expect(r.body.source).toContain('官方參考值');
    expect(r.body.cmsMonthlyQuota).toBeDefined();
    expect(r.body.respiteAnnualQuota).toBeDefined();
    expect(r.body.assistiveDeviceQuota).toBeDefined();
    expect(r.body.copayRatio).toBeDefined();
    expect(r.body.foreignCaregiverQuotaRatio).toBeDefined();
    expect(r.body.pending).toBeDefined(); // 未取/待官方項明列
  });

  it('唯讀：對 /charge-codes 寫入（POST）無路由 → 404（端點不接受寫入）', async () => {
    const r = await request(app.getHttpServer()).post('/charge-codes')
      .set({ Authorization: `Bearer ${token()}` }).send({ code: 'HACK01', unitPrice: 1 });
    expect(r.status).toBe(404);
  });

  it('deny：缺 ChargeItem.r scope → 403（兩端點）', async () => {
    expect((await getCodes('', 'user/Observation.r')).status).toBe(403);
    expect((await getRates('user/Observation.r')).status).toBe(403);
  });
});
