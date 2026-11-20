import { CHARGE_CODE_PRICES } from '../charge-item/charge-codes-official';

/**
 * CR-10 照顧服務計畫「預設值主檔」定義（單一真相；純函式、可單元測）。
 *
 * 來源：研究 docs/research/REAL-SYSTEM-PARITY-dayCare-20261118.md §7.1（服務項目＝給付碼主檔）
 *   ＋§7.8（`LTCItemDefault.html`：每個服務給付碼 → 照顧目標／照護服務執行計劃／評值 三段預設文字）。
 * FHIR 對映：ActivityDefinition（服務項目定義：碼＋三段預設文字欄位）＋ CarePlan.activity 藍本。
 *
 * 🔴 零金額（packet 硬紅線）：本主檔**刻意不含任何 unitPrice/amount/費率/額度/部分負擔欄位**。
 * 🔴 只讀復用既有 66 碼：合法碼驗證「只讀 import」既有 charge-item/charge-codes-official.ts 的
 *    CHARGE_CODE_PRICES 之 `code` 欄——**不複製碼表、不讀其金額欄、不改該檔**。
 * 🟠 不臆造：官方逐碼『照顧目標/執行計劃/評值』逐字預設文字（LTCItemDefault.html 未爬正本）＝residual；
 *    本輪只建「碼→三段」可填結構，三段文字由機構自填或留空（允許空字串＝待機構填）。
 */

/** care-goal 預設值主檔 profile（專案命名空間，沿用 fhir.ltcs-ng.tw）。 */
export const CARE_GOAL_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsCareGoalDefault';

/** Idempotency 識別碼系統（conditionalCreate 重放鍵；比照 charge-item 慣例）。 */
export const CARE_GOAL_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/care-goal-idempotency';

/** 服務給付碼 CodeSystem（沿用 charge-item 既有碼系統 URL：兩模組同指一套官方碼，不另鑄）。 */
export const LTC_BENEFIT_CODE_SYSTEM =
  'https://fhir.ltcs-ng.tw/CodeSystem/ltc-benefit-code';

/**
 * 三段預設值在 ActivityDefinition 承載用的 extension url（結構錨點）。
 * 逐碼逐字官方預設內容＝residual；此處只定義「哪三段」的結構位置。
 */
export const CARE_GOAL_SEGMENT_URLS = {
  careGoal: 'https://fhir.ltcs-ng.tw/StructureDefinition/care-goal',
  executionPlan: 'https://fhir.ltcs-ng.tw/StructureDefinition/care-execution-plan',
  evaluation: 'https://fhir.ltcs-ng.tw/StructureDefinition/care-evaluation',
} as const;

/**
 * 合法服務給付碼集合＝只讀引用既有 CHARGE_CODE_PRICES 的 `code` 欄。
 * 🔴 只取 code；不複製碼表結構、不讀 unitPrice/remoteIslandPrice（零金額）、不改來源檔。
 */
export const VALID_BENEFIT_CODES: ReadonlySet<string> = new Set(
  CHARGE_CODE_PRICES.map((p) => p.code),
);

/** 碼是否在既有官方 66 碼表內（合法碼驗證的單一判準）。 */
export function isValidBenefitCode(code: string): boolean {
  return VALID_BENEFIT_CODES.has(code);
}

/** 三段預設文字（機構可填；執行計劃/評值允許空＝待機構填，照顧目標必填由 controller 把關）。 */
export interface CareGoalSegments {
  readonly careGoal: string;
  readonly executionPlan: string;
  readonly evaluation: string;
}

/** 建主檔的輸入（碼＋三段＋冪等鍵）。 */
export interface CareGoalDefaultInput extends CareGoalSegments {
  readonly benefitCode: string;
  readonly idempotencyKey: string;
}

/**
 * 建「服務給付碼 → 照顧目標／照護服務執行計劃／評值」預設值主檔 FHIR ActivityDefinition（純函式）。
 * 🔴 零金額：回傳資源刻意不含任何金額/費率欄位；三段文字以 extension 承載（結構骨架、內容可空）。
 * 冪等：identifier 帶 Idempotency-Key，供 conditionalCreate 重放命中。
 */
export function buildCareGoalActivityDefinition(
  input: CareGoalDefaultInput,
): Record<string, unknown> {
  return {
    resourceType: 'ActivityDefinition',
    meta: { profile: [CARE_GOAL_PROFILE] },
    identifier: [{ system: CARE_GOAL_IDEMPOTENCY_SYSTEM, value: input.idempotencyKey }],
    status: 'active',
    kind: 'ServiceRequest',
    // 碼＝既有官方給付碼（合法性由 isValidBenefitCode 於 controller 把關）。
    code: { coding: [{ system: LTC_BENEFIT_CODE_SYSTEM, code: input.benefitCode }] },
    // 三段預設文字（機構可填預設值欄位；官方逐字＝residual，允許空字串）。
    extension: [
      { url: CARE_GOAL_SEGMENT_URLS.careGoal, valueString: input.careGoal },
      { url: CARE_GOAL_SEGMENT_URLS.executionPlan, valueString: input.executionPlan },
      { url: CARE_GOAL_SEGMENT_URLS.evaluation, valueString: input.evaluation },
    ],
  };
}
