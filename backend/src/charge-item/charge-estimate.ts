/**
 * 第1包（照顧及專業服務）月帳單「唯讀試算」組合層。
 *
 * 把官方值（official-rates：CMS 月額／部分負擔比率／外籍 30%；charge-codes-official：66 碼單價）
 * 「注入」pricing-engine 的純函式 computeItemCharge，算出一張範例帳單。引擎本身仍零內建數字。
 *
 * 🔴🔴 僅「試算顯示」：不對外送件、不申報、不寫任何申報檔、不落地帳單。
 *   官方值仍待上線前非作者對 PDF 終覆核；本試算為非正式、僅供機構端即時參考。
 * 範圍：第1包 照顧及專業（CMS 月額＋careAndProfessional 部分負擔）。
 *   喘息（第4包年度）、輔具（第3包 3 年）額度/負擔屬不同週期與比率，不在本試算（另輪）。
 */
import {
  CMS_MONTHLY_QUOTA,
  COPAY_RATIO,
  FOREIGN_CAREGIVER_QUOTA_RATIO,
} from './official-rates';
import { CHARGE_CODE_PRICES } from './charge-codes-official';
import { computeItemCharge } from './pricing-engine';
import { FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX, HouseholdType } from './pricing.contract';

/** 戶別 → 部分負擔比率 key（第一類=低收 0%、第二類=中低收、第三類=一般）。 */
const COPAY_KEY: Record<HouseholdType, 'type1' | 'type2' | 'type3'> = {
  'low-income': 'type1',
  'mid-low-income': 'type2',
  general: 'type3',
};

/** 碼→單價查表（一次建、供查；碼大小寫不敏感）。 */
const PRICE_BY_CODE = new Map(CHARGE_CODE_PRICES.map((c) => [c.code.toUpperCase(), c]));

export interface ChargeEstimateInput {
  /** CMS 失能等級（2-8；第1級未失能不給付）。 */
  cmsLevel: number;
  /** 戶別三類。 */
  householdType: HouseholdType;
  /** 是否聘外籍看護家庭（第1包額度降為 30%、且限非 BA 碼）。 */
  foreignCaregiver?: boolean;
  /** 是否原住民族地區及離島（取 remoteIslandPrice）。 */
  remoteIsland?: boolean;
  /** 使用服務碼×次數清單。 */
  lines: Array<{ code: string; quantity: number }>;
}

export interface ChargeEstimateLine {
  code: string;
  quantity: number;
  unitPrice: number;
  lineGross: number;
  /** 是否納入額度支應（外籍家庭之 BA 碼 → false，限非 BA）。 */
  quotaEligible: boolean;
  /** 官方碼表是否查得單價（查無 → 單價 0、不臆造）。 */
  priceFound: boolean;
}

export interface ChargeEstimate {
  disclaimer: string;
  cmsLevel: number;
  householdType: HouseholdType;
  foreignCaregiver: boolean;
  remoteIsland: boolean;
  /** 第1包 CMS 月額（外籍家庭 × 30%）。 */
  monthlyQuota: number;
  copayRatio: number;
  lines: ChargeEstimateLine[];
  /** 本月照顧專業總用量（Σ 各碼金額）。 */
  totalUsage: number;
  /** 可納入額度之用量（排除外籍家庭之 BA 碼）。 */
  quotaEligibleUsage: number;
  /** 額度支應部分。 */
  coveredByQuota: number;
  /** 超額（100% 自費）。 */
  overQuota: number;
  /** 額度內戶別自付。 */
  copayOnCovered: number;
  /** 不納入額度（外籍 BA）之全額自費。 */
  nonEligibleSelfPay: number;
  /** 住民應付＝額度內自付 ＋ 超額自費 ＋ 不納入額度自費。 */
  patientPayable: number;
  /** 扣用量後剩餘額度。 */
  quotaRemaining: number;
  /** 查無官方單價的碼（不臆造，計為 0 並列此）。 */
  unknownCodes: string[];
}

export const CHARGE_ESTIMATE_DISCLAIMER = '試算（官方值待終覆核）、非正式申報；不對外送件/申報。';

/**
 * 第1包照顧專業月帳單試算（純函式）。所有費率/單價/額度來自官方設定檔（注入）；
 * 本函式僅做查表＋算術＋委派 pricing-engine，無任何內建費率/金額字面值。
 */
export function estimateCharge(input: ChargeEstimateInput): ChargeEstimate {
  const copayRatio = COPAY_RATIO.careAndProfessional[COPAY_KEY[input.householdType]];
  const baseQuota = CMS_MONTHLY_QUOTA[input.cmsLevel] ?? 0;
  const monthlyQuota = input.foreignCaregiver ? baseQuota * FOREIGN_CAREGIVER_QUOTA_RATIO : baseQuota;

  const unknownCodes: string[] = [];
  const lines: ChargeEstimateLine[] = input.lines.map((l) => {
    const hit = PRICE_BY_CODE.get(String(l.code).toUpperCase());
    const priceFound = hit !== undefined;
    if (!priceFound) unknownCodes.push(l.code);
    const unitPrice = priceFound ? (input.remoteIsland ? hit!.remoteIslandPrice : hit!.unitPrice) : 0;
    const lineGross = l.quantity * unitPrice;
    const isBa = String(l.code).toUpperCase().startsWith(FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX);
    const quotaEligible = !(input.foreignCaregiver && isBa);
    return { code: l.code, quantity: l.quantity, unitPrice, lineGross, quotaEligible, priceFound };
  });

  const totalUsage = lines.reduce((s, l) => s + l.lineGross, 0);
  const quotaEligibleUsage = lines.filter((l) => l.quotaEligible).reduce((s, l) => s + l.lineGross, 0);
  const nonEligibleSelfPay = totalUsage - quotaEligibleUsage;

  // 把官方值注入引擎：以可納入額度之用量為 gross，依官方月額/比率算額度支應與戶別自付。
  const eng = computeItemCharge(
    { quantity: 1, unitPrice: quotaEligibleUsage },
    { remaining: monthlyQuota },
    { copayRatio },
  );

  return {
    disclaimer: CHARGE_ESTIMATE_DISCLAIMER,
    cmsLevel: input.cmsLevel,
    householdType: input.householdType,
    foreignCaregiver: !!input.foreignCaregiver,
    remoteIsland: !!input.remoteIsland,
    monthlyQuota,
    copayRatio,
    lines,
    totalUsage,
    quotaEligibleUsage,
    coveredByQuota: eng.coveredByQuota,
    overQuota: eng.overQuota,
    copayOnCovered: eng.copayOnCovered,
    nonEligibleSelfPay,
    patientPayable: eng.patientPayable + nonEligibleSelfPay,
    quotaRemaining: eng.quotaRemainingAfter,
    unknownCodes,
  };
}
