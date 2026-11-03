/**
 * 論件扣額引擎骨架：數量 × 單價 → 先扣額度 → 超額 全額自費 → 戶別自付。
 *
 * 🔴🔴 硬紅線：引擎本身零內建金額/費率/比率/官方碼。單價、剩餘額度、戶別自付比率一律由
 *   參數「注入」（injected）；本檔無任何費率/金額字面值。數量為業務資料（服務次數），非費率。
 * 「超額 全額自費」＝超額部分全額計入住民應付（以加總表達，無需任何比率字面值）。
 * 四捨五入/進位規則＝官方來源，骨架不內建（故本引擎回原始算術值，進位待注入規則處理）。
 */

/** 單筆服務輸入。 */
export interface ChargeLineInput {
  /** 數量（業務資料：服務次數／單位數，非費率）。 */
  quantity: number;
  /** 單價（注入；官方來源，非骨架內建）。 */
  unitPrice: number;
}

/** 額度餘額（注入；若有外籍看護等比率調整，由上游先調整後再注入 remaining）。 */
export interface QuotaBalance {
  /** 剩餘可用額度（注入）。 */
  remaining: number;
}

/** 戶別自付因子（注入）。 */
export interface CopayFactors {
  /** 戶別自付比率（注入；官方來源，非骨架內建）。 */
  copayRatio: number;
}

/** 扣額明細（全部由輸入/注入值經算術推導，無任何內建數字）。 */
export interface ChargeBreakdown {
  /** 應計總額＝數量 × 單價。 */
  gross: number;
  /** 由額度支應之部分。 */
  coveredByQuota: number;
  /** 超出額度之部分（全額自費）。 */
  overQuota: number;
  /** 額度內之戶別自付。 */
  copayOnCovered: number;
  /** 住民應付＝額度內自付 ＋ 超額自費。 */
  patientPayable: number;
  /** 扣額後剩餘額度。 */
  quotaRemainingAfter: number;
}

/**
 * 純函式計價：僅算術，所有數值來自輸入（數量）或注入（單價／剩餘額度／自付比率）。
 * 步驟：gross＝數量×單價 → 先以額度支應(coveredByQuota) → 超額(overQuota)全額自費
 *       → 額度內按戶別比率自付(copayOnCovered) → 住民應付＝copayOnCovered＋overQuota。
 */
export function computeItemCharge(
  line: ChargeLineInput,
  quota: QuotaBalance,
  copay: CopayFactors,
): ChargeBreakdown {
  const gross = line.quantity * line.unitPrice;
  const coveredByQuota = Math.min(gross, quota.remaining);
  const overQuota = gross - coveredByQuota; // 超額部分（全額自費）
  const copayOnCovered = coveredByQuota * copay.copayRatio; // 額度內戶別自付
  const patientPayable = copayOnCovered + overQuota; // 超額 全額自費全額計入
  const quotaRemainingAfter = quota.remaining - coveredByQuota;
  return { gross, coveredByQuota, overQuota, copayOnCovered, patientPayable, quotaRemainingAfter };
}
