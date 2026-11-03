import { computeItemCharge } from '../src/charge-item/pricing-engine';
import {
  BENEFIT_PACKAGES,
  HOUSEHOLD_TYPES,
  PENDING_AMOUNT,
  PENDING_RATIO,
  FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX,
  selectEffective,
  EffectiveDated,
} from '../src/charge-item/pricing.contract';

/**
 * 四包錢計價骨架單元測試。
 * ⚠️ 本檔所有數值皆為「假注入費率/額度」（FAKE、非官方），僅驗算法正確，不代表任何真實費率。
 * 🔴 引擎與結構骨架本身不得內建真實金額/費率/官方碼（另由 commit 前紅線自檢 grep 把關）。
 */
// ── 假注入值（FAKE，非官方費率；僅供驗算法）──
const FAKE_UNIT_PRICE = 100; // fake 單價
const FAKE_REMAINING = 250; // fake 剩餘額度
const FAKE_COPAY_HALF = 0.5; // fake 自付比率（取 0.5 避免浮點誤差；非官方 0.16/0.05）
const FAKE_COPAY_ZERO = 0; // fake 低收情境自付 0（非官方值）

describe('論件扣額引擎 computeItemCharge（注入費率、零內建數字）', () => {
  it('全額度內：gross<=remaining → 無超額、額度內按比率自付', () => {
    const r = computeItemCharge({ quantity: 2, unitPrice: FAKE_UNIT_PRICE }, { remaining: FAKE_REMAINING }, { copayRatio: FAKE_COPAY_HALF });
    expect(r.gross).toBe(200);
    expect(r.coveredByQuota).toBe(200);
    expect(r.overQuota).toBe(0);
    expect(r.copayOnCovered).toBe(100); // 200 × 0.5(fake)
    expect(r.patientPayable).toBe(100);
    expect(r.quotaRemainingAfter).toBe(50);
  });

  it('超額：gross>remaining → 超額 100% 自費 ＋ 額度內自付；額度歸零', () => {
    const r = computeItemCharge({ quantity: 3, unitPrice: FAKE_UNIT_PRICE }, { remaining: FAKE_REMAINING }, { copayRatio: FAKE_COPAY_HALF });
    expect(r.gross).toBe(300);
    expect(r.coveredByQuota).toBe(250);
    expect(r.overQuota).toBe(50); // 300 - 250
    expect(r.copayOnCovered).toBe(125); // 250 × 0.5(fake)
    expect(r.patientPayable).toBe(175); // 125 額度內自付 + 50 超額全額
    expect(r.quotaRemainingAfter).toBe(0);
  });

  it('戶別自付 0（fake 低收情境）：額度內自付為 0，住民僅付超額', () => {
    const r = computeItemCharge({ quantity: 3, unitPrice: FAKE_UNIT_PRICE }, { remaining: FAKE_REMAINING }, { copayRatio: FAKE_COPAY_ZERO });
    expect(r.copayOnCovered).toBe(0);
    expect(r.overQuota).toBe(50);
    expect(r.patientPayable).toBe(50); // 僅超額 100% 自費
  });
});

describe('版本選擇 selectEffective（以服務發生日選版本；切點為日期非金額）', () => {
  const versions: EffectiveDated<string>[] = [
    { effectiveFrom: '2026-01-01', effectiveTo: '2026-07-01', rule: 'v115-1-1' },
    { effectiveFrom: '2026-07-01', effectiveTo: null, rule: 'v115-7-1' },
  ];

  it('服務日落在第一段 → 選 115/1/1 版', () => {
    expect(selectEffective(versions, '2026-03-15')?.rule).toBe('v115-1-1');
  });
  it('服務日落在第二段（切點含起、不含迄）→ 選 115/7/1 版', () => {
    expect(selectEffective(versions, '2026-07-01')?.rule).toBe('v115-7-1');
    expect(selectEffective(versions, '2026-09-01')?.rule).toBe('v115-7-1');
  });
  it('服務日早於最早版本 → null（fail-closed）；日期不可解析 → null', () => {
    expect(selectEffective(versions, '2025-12-31')).toBeNull();
    expect(selectEffective(versions, 'not-a-date')).toBeNull();
  });
});

describe('🔴 紅線守衛：骨架不得內建金額/費率數字（佔位恆 null）', () => {
  it('金額佔位 value 恆 null、幣別 TWD、來源 pending-official', () => {
    expect(PENDING_AMOUNT.value).toBeNull();
    expect(PENDING_AMOUNT.currency).toBe('TWD');
    expect(PENDING_AMOUNT.source).toBe('pending-official');
  });
  it('比率佔位 value 恆 null', () => {
    expect(PENDING_RATIO.value).toBeNull();
  });
  it('四包序號、戶別列舉、外籍碼前綴為分類標記（非金額/非完整碼）', () => {
    expect(BENEFIT_PACKAGES).toEqual([1, 2, 3, 4]);
    expect(HOUSEHOLD_TYPES).toEqual(['general', 'mid-low-income', 'low-income']);
    expect(FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX).toBe('BA'); // 前綴分類、不接數字
  });
});
