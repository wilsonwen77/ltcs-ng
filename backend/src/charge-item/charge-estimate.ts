/**
 * 第1包（照顧及專業服務）月帳單「唯讀試算」組合層。
 *
 * 把官方值（official-rates：CMS 月額／部分負擔比率／外籍 30%；charge-codes-official：66 碼單價）
 * 「注入」pricing-engine 的純函式 computeItemCharge，算出一張範例帳單。引擎本身仍零內建數字。
 * 回應形狀對齊前端計價試算頁消費端合約（w2-frontend，2026-11-03）以減少雙邊返工。
 *
 * 🔴🔴 僅「試算顯示」：不對外送件、不申報、不寫任何申報檔、不落地帳單。
 *   官方值仍待上線前非作者對 PDF 終覆核；本試算為非正式、僅供機構端即時參考。
 * 範圍：第1包 照顧及專業（CMS 月額＋careAndProfessional 部分負擔）。
 *   喘息（第4包年度）、輔具（第3包 3 年）額度/負擔屬不同週期與比率，不在本試算（另輪）。
 * 金額以元整（Math.round 至元；精確進位規則＝官方、待覆核）。
 */
import {
  CMS_MONTHLY_QUOTA,
  COPAY_RATIO,
  FOREIGN_CAREGIVER_QUOTA_RATIO,
  OFFICIAL_RATES_EFFECTIVE_FROM,
  OFFICIAL_RATES_SOURCE,
} from './official-rates';
import { CHARGE_CODE_PRICES } from './charge-codes-official';
import { computeItemCharge } from './pricing-engine';
import { FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX } from './pricing.contract';

/** 試算頁戶別列舉（對齊前端合約）：一般/中低收/低收。 */
export const ESTIMATE_HOUSEHOLD_TYPES = ['general', 'middle-low', 'low'] as const;
export type EstimateHouseholdType = (typeof ESTIMATE_HOUSEHOLD_TYPES)[number];

/** 戶別 → 部分負擔比率 key（第一類=低收 0%、第二類=中低收、第三類=一般）。 */
const COPAY_KEY: Record<EstimateHouseholdType, 'type1' | 'type2' | 'type3'> = {
  low: 'type1',
  'middle-low': 'type2',
  general: 'type3',
};

/** 碼→單價查表（一次建、供查；碼大小寫不敏感）。 */
const PRICE_BY_CODE = new Map(CHARGE_CODE_PRICES.map((c) => [c.code.toUpperCase(), c]));

export interface ChargeEstimateInput {
  /** CMS 失能等級（2-8；第1級未失能不給付）。 */
  cmsLevel: number;
  /** 戶別：general|middle-low|low。 */
  householdType: EstimateHouseholdType;
  /** 是否聘外籍看護家庭（第1包額度降為 30%、且限非 BA 碼）。 */
  foreignCaregiver?: boolean;
  /** 是否原住民族地區及離島（取 remoteIslandPrice）。 */
  remoteIsland?: boolean;
  /** 使用服務碼×次數清單。 */
  items: Array<{ code: string; quantity: number }>;
}

export interface ChargeEstimateLine {
  code: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  /** 是否納入額度支應（外籍家庭之 BA 碼 → false，限非 BA）。 */
  quotaEligible: boolean;
  /** 官方碼表查無單價 / 待官方複核（計 0、不臆造）。 */
  pending: boolean;
}

export interface ChargeEstimate {
  source: string;
  effectiveFrom: string;
  disclaimer: string;
  cmsLevel: number;
  householdType: EstimateHouseholdType;
  foreignCaregiver: boolean;
  remoteIsland: boolean;
  /** 第1包 CMS 月額（外籍家庭 × 30%）。 */
  monthlyQuota: number;
  copayRatio: number;
  lines: ChargeEstimateLine[];
  /** 本月照顧專業總用量（Σ 各碼小計）。 */
  usedAmount: number;
  /** 可納入額度之用量（排除外籍家庭之 BA 碼）。 */
  quotaEligibleAmount: number;
  /** 額度支應金額。 */
  withinQuotaAmount: number;
  /** 超額金額。 */
  overQuotaAmount: number;
  /** 額度內戶別自付＝withinQuota × copayRatio（元整）。 */
  copayAmount: number;
  /** 政府給付＝withinQuota − 額度內自付。 */
  govSubsidy: number;
  /** 超額 100% 自費（＝overQuotaAmount）。 */
  overQuotaSelfPay: number;
  /** 不納入額度（外籍 BA）之全額自費。 */
  nonEligibleSelfPay: number;
  /** 住民總自付＝額度內自付 ＋ 超額自費 ＋ 不納入額度自費。 */
  totalSelfPay: number;
  /** 扣用量後剩餘額度。 */
  remainingQuota: number;
  /** 待處理項：查無/待官方複核之碼清單＋說明。 */
  pending: { unknownCodes: string[]; note: string };
}

export const CHARGE_ESTIMATE_DISCLAIMER = '試算（官方值待終覆核）、非正式申報；不對外送件/申報。';

/**
 * 第1包照顧專業月帳單試算（純函式）。費率/單價/額度全來自官方設定檔（注入）；
 * 本函式僅查表＋算術＋委派 pricing-engine，無任何內建費率/金額字面值。
 */
export function estimateCharge(input: ChargeEstimateInput): ChargeEstimate {
  const copayRatio = COPAY_RATIO.careAndProfessional[COPAY_KEY[input.householdType]];
  const baseQuota = CMS_MONTHLY_QUOTA[input.cmsLevel] ?? 0;
  const monthlyQuota = input.foreignCaregiver ? baseQuota * FOREIGN_CAREGIVER_QUOTA_RATIO : baseQuota;

  const unknownCodes: string[] = [];
  const lines: ChargeEstimateLine[] = input.items.map((l) => {
    const hit = PRICE_BY_CODE.get(String(l.code).toUpperCase());
    const priceFound = hit !== undefined;
    if (!priceFound) unknownCodes.push(l.code);
    const unitPrice = priceFound ? (input.remoteIsland ? hit!.remoteIslandPrice : hit!.unitPrice) : 0;
    const subtotal = l.quantity * unitPrice;
    const isBa = String(l.code).toUpperCase().startsWith(FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX);
    const quotaEligible = !(input.foreignCaregiver && isBa);
    return { code: l.code, quantity: l.quantity, unitPrice, subtotal, quotaEligible, pending: !priceFound };
  });

  const usedAmount = lines.reduce((s, l) => s + l.subtotal, 0);
  const quotaEligibleAmount = lines.filter((l) => l.quotaEligible).reduce((s, l) => s + l.subtotal, 0);
  const nonEligibleSelfPay = usedAmount - quotaEligibleAmount;

  // 把官方值注入引擎做額度切分（可納入額度用量 vs 超額）。
  const eng = computeItemCharge(
    { quantity: 1, unitPrice: quotaEligibleAmount },
    { remaining: monthlyQuota },
    { copayRatio },
  );
  const withinQuotaAmount = eng.coveredByQuota;
  const overQuotaAmount = eng.overQuota;
  const copayAmount = Math.round(eng.copayOnCovered); // 元整
  const govSubsidy = withinQuotaAmount - copayAmount;
  const overQuotaSelfPay = overQuotaAmount;
  const totalSelfPay = copayAmount + overQuotaSelfPay + nonEligibleSelfPay;

  return {
    source: OFFICIAL_RATES_SOURCE,
    effectiveFrom: OFFICIAL_RATES_EFFECTIVE_FROM,
    disclaimer: CHARGE_ESTIMATE_DISCLAIMER,
    cmsLevel: input.cmsLevel,
    householdType: input.householdType,
    foreignCaregiver: !!input.foreignCaregiver,
    remoteIsland: !!input.remoteIsland,
    monthlyQuota,
    copayRatio,
    lines,
    usedAmount,
    quotaEligibleAmount,
    withinQuotaAmount,
    overQuotaAmount,
    copayAmount,
    govSubsidy,
    overQuotaSelfPay,
    nonEligibleSelfPay,
    totalSelfPay,
    remainingQuota: eng.quotaRemainingAfter,
    pending: { unknownCodes, note: '查無官方單價或待官方複核之碼（計 0、不臆造）' },
  };
}
