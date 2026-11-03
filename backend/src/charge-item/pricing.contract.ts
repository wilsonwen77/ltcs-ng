/**
 * 四包錢計價「純資料模型骨架」（M 級結構；研究標 🟡「資料模型可先備」的結構層）。
 *
 * 🔴🔴 硬紅線（本檔嚴守）：
 *   - 不得內建任何真實金額/費率/比率數字（一律官方佔位；禁寫任何費率/金額字面值）。
 *   - 不得內建任何官方給付碼（GA/BA/CA/DA… 接數字的碼值）。
 *   - 所有 amount/ratio 一律「官方來源佔位」(value=null)，待 Wilson＋官方正本注入。
 *   可留（非金額）：四包序號(1-4)、週期、戶別列舉、切換「日期」(115/1/1、115/7/1)、
 *   碼「前綴」分類規則(如 "BA" 前綴，不接數字)。
 *
 * 本檔只定義「形狀」與版本選擇邏輯；實際填值＝回控制中樞＋官方正本。
 * 接既有 charge-item 模組（charge-item.contract 僅記單筆可申報項目，不計價）。
 */

/** 四包別序號（1-4）：僅序號、非金額、非給付碼。各包額度獨立、不得流用。 */
export type BenefitPackage = 1 | 2 | 3 | 4;
export const BENEFIT_PACKAGES: readonly BenefitPackage[] = [1, 2, 3, 4];

/** 額度週期（月/年/3年）。 */
export const QUOTA_PERIODS = ['monthly', 'yearly', 'triennial'] as const;
export type QuotaPeriod = (typeof QUOTA_PERIODS)[number];

/** 戶別（一般/中低收/低收）。 */
export const HOUSEHOLD_TYPES = ['general', 'mid-low-income', 'low-income'] as const;
export type HouseholdType = (typeof HOUSEHOLD_TYPES)[number];

/**
 * 金額佔位：值一律由官方正本注入；骨架階段 value 恆 null（🔴 不得寫任何金額數字）。
 */
export interface OfficialAmountPlaceholder {
  /** 幣別固定 TWD（分類標記、非金額）。 */
  currency: 'TWD';
  /** 🔴 待官方正本；骨架不得填數字。 */
  value: null;
  /** 來源狀態：官方正本未到。 */
  source: 'pending-official';
}
export const PENDING_AMOUNT: OfficialAmountPlaceholder = { currency: 'TWD', value: null, source: 'pending-official' };

/**
 * 比率佔位：值一律由官方正本注入；骨架階段 value 恆 null（🔴 不得寫任何真實比率字面值）。
 */
export interface OfficialRatioPlaceholder {
  /** 🔴 待官方正本；骨架不得填數字。 */
  value: null;
  source: 'pending-official';
}
export const PENDING_RATIO: OfficialRatioPlaceholder = { value: null, source: 'pending-official' };

/** 1) 四包額度帳規則「形狀」（各包一本、各自週期歸零、不得流用）。 */
export interface QuotaRule {
  package: BenefitPackage;
  /** CMS 照護等級（選填；字串分類、非金額）。 */
  cmsLevel?: string;
  period: QuotaPeriod;
  /** 🔴 額度金額＝官方來源佔位。 */
  amount: OfficialAmountPlaceholder;
  /** 可結轉月數（規則參數；骨架不預設數字，待官方 → null/未定）。 */
  rolloverMonths?: number | null;
  /** 不得流用群組：同群內各包額度不得互相流用（分類標記、非金額）。 */
  noTransferGroup: string;
}

/** 2) 戶別部分負擔規則「形狀」。 */
export interface CopayRule {
  householdType: HouseholdType;
  /** 🔴 自付比率＝官方來源佔位（不得填任何真實比率數字）。 */
  ratio: OfficialRatioPlaceholder;
  /** 免部分負擔碼（由官方碼表注入；骨架為空陣列、不內建碼值）。 */
  exemptCodes: string[];
}

/** 3) 外籍看護家庭規則「形狀」。 */
export interface ForeignCaregiverRule {
  /** 🔴 額度比率＝官方來源佔位（不得填任何真實比率數字）。 */
  quotaRatio: OfficialRatioPlaceholder;
  /** 排除碼「前綴」分類規則（非金額、非完整碼）：聘外籍家庭限非此前綴碼組合。 */
  excludedCodePrefix: string;
}
/** 外籍看護排除碼前綴（碼分類規則、非金額、不接數字；研究標可留）。 */
export const FOREIGN_CAREGIVER_EXCLUDED_CODE_PREFIX = 'BA';

/**
 * 5) 版本選擇：以「服務發生日」選生效版本。切換日為日期、非金額（115/1/1、115/7/1）。
 */
export const LTC_RULE_EFFECTIVE_CUTOVERS = ['2026-01-01', '2026-07-01'] as const; // 115/1/1、115/7/1

export interface EffectiveDated<T> {
  /** 生效起（ISO 日期，含）。 */
  effectiveFrom: string;
  /** 生效迄（ISO 日期，不含；null＝仍有效）。 */
  effectiveTo?: string | null;
  rule: T;
}

/**
 * 以服務發生日挑選生效版本：取 effectiveFrom<=date 且 (無 effectiveTo 或 date<effectiveTo) 中
 * effectiveFrom 最新者；無適用版本或日期不可解析 → null（fail-closed）。
 */
export function selectEffective<T>(versions: EffectiveDated<T>[], serviceDate: string): EffectiveDated<T> | null {
  const t = Date.parse(serviceDate);
  if (Number.isNaN(t)) return null;
  const applicable = versions.filter((v) => {
    const from = Date.parse(v.effectiveFrom);
    if (Number.isNaN(from) || from > t) return false;
    const to = v.effectiveTo ? Date.parse(v.effectiveTo) : null;
    return to === null || t < to;
  });
  if (applicable.length === 0) return null;
  return applicable.reduce((a, b) => (Date.parse(b.effectiveFrom) > Date.parse(a.effectiveFrom) ? b : a));
}
