/**
 * 長照 3.0 intake 資格放寬（參數化、以生效日選版本）。
 *
 * 依據 SPEC-BASELINE v2.4 §長照3.0 / MODULE-MATRIX §1.5c（缺口3）。自長照3.0 第一階段
 * （民國114/9/1 = 2025-09-01）起，開案資格三放寬：
 *   ① 年輕型失智：刪除失智症 50 歲年齡下限（仍須通過等級評估）。
 *   ② PAC 急性後期整合照護：取消年齡限制。
 *   ③ 外籍看護家庭：仍可申請日照/家托等社區式服務——intake 不得因已聘外籍看護直接擋社區式。
 *
 * 設計：本模組把三放寬表達為「以生效日選版本」的資格旗標，供 intake 開案時記錄於 EpisodeOfCare
 * （純記錄、可被稽核）。intake 本身不設年齡/外籍看護的拒收路徑＝放寬即「不擋」。
 *
 * 🔴 紅線（本模組一律不碰，回 Wilson）：四包錢額度/論件計價/部分負擔、外籍看護家庭 30% 給付、
 *   住宿補助金額、申報介接。本檔只表達「資格是否放寬」旗標，無任何金額/額度。
 */

/** EpisodeOfCare 承載「已套用的長照3.0 放寬旗標」extension URL（純記錄）。 */
export const LTC3_INTAKE_ELIGIBILITY_EXTENSION =
  'https://fhir.ltcs-ng.tw/StructureDefinition/ltc3-intake-eligibility';

/** 長照3.0 第一階段生效日（民國114/9/1 = 2025-09-01，台北）。放寬自此日（含）起適用。 */
export const LTC3_RELAXATION_EFFECTIVE_FROM = '2025-09-01';

/** 三項開案資格放寬旗標。 */
export interface Ltc3IntakeEligibility {
  /** 年輕型失智：刪除 50 歲年齡下限（仍須等級評估）。 */
  youngOnsetDementiaNoAgeFloor: boolean;
  /** PAC 急性後期整合照護：取消年齡限制。 */
  pacNoAgeLimit: boolean;
  /** 外籍看護家庭仍可申請社區式服務（intake 不得因此直接擋）。 */
  foreignCaregiverMayUseCommunity: boolean;
}

/**
 * 以「服務發生日」選版本：生效日（含）起套用三放寬；之前（或日期無法解析）維持舊制（全 false）。
 * serviceDate 省略＝以伺服器當下判定。確定性、與機器時區無關（純比較 epoch）。
 */
export function ltc3IntakeEligibility(serviceDate?: unknown): Ltc3IntakeEligibility {
  const raw = typeof serviceDate === 'string' && serviceDate.trim() !== '' ? serviceDate : new Date().toISOString();
  const t = Date.parse(raw);
  const on = !Number.isNaN(t) && t >= Date.parse(LTC3_RELAXATION_EFFECTIVE_FROM);
  return {
    youngOnsetDementiaNoAgeFloor: on,
    pacNoAgeLimit: on,
    foreignCaregiverMayUseCommunity: on,
  };
}

/** 建 EpisodeOfCare 用的放寬旗標 extension（巢狀 valueBoolean；純記錄、無金額）。 */
export function ltc3EligibilityExtension(e: Ltc3IntakeEligibility): {
  url: string;
  extension: Array<{ url: string; valueBoolean: boolean }>;
} {
  return {
    url: LTC3_INTAKE_ELIGIBILITY_EXTENSION,
    extension: [
      { url: 'youngOnsetDementiaNoAgeFloor', valueBoolean: e.youngOnsetDementiaNoAgeFloor },
      { url: 'pacNoAgeLimit', valueBoolean: e.pacNoAgeLimit },
      { url: 'foreignCaregiverMayUseCommunity', valueBoolean: e.foreignCaregiverMayUseCommunity },
    ],
  };
}
