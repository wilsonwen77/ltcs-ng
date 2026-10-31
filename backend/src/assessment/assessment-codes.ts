/**
 * Batch3 評估代碼（對齊 worker-g canonical，單一真相；供 BFF / 前端 ValueSet 對齊）。
 *
 * 開案後評估以標準 FHIR **Observation** 承載（共用既有 FhirController /fhir/Observation CRUD，不另建端點）：
 * - Observation.code.coding = { system: ASSESSMENT_SYSTEM, code: 'barthel' | 'cms' }
 * - Observation.subject = Patient/<個案住民>（綁個案；租戶由 BFF 蓋章、逐物件 enforce）
 * - 巴氏量表(barthel) → valueQuantity.value / valueInteger (0–100 總分，數值值域)
 * - CMS 照顧管理等級(cms) → valueCodeableConcept(CMSLevel 碼；長照需要等級，coded 非數值)
 *
 * 來源：worker-g canonical（控制中心轉達 2026-10-23）。CMS=「照顧管理等級 CMSLevel」(非失能等級 DisabilityLevel)。
 */
/** AssessmentType CodeSystem（評估「型別」碼的 system）。 */
export const ASSESSMENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/AssessmentType';

/** 巴氏量表(Barthel Index)型別碼；值＝總分 0–100(數值)。 */
export const BARTHEL_CODE = 'barthel';
export const BARTHEL_RANGE = { min: 0, max: 100 } as const;

/** CMS 照顧管理等級型別碼；值＝CMSLevel 碼(coded)。 */
export const CMS_CODE = 'cms';
/**
 * CMSLevel 值碼集(照顧管理等級／長照需要等級)：worker-g 實際 10 碼，內容雜湊 `CMSLevel-<8hex>`
 * (Gate#10 碼穩定慣例；非序號碼 1a/1b…)。display 對照見各碼後註。驗證以「碼字串 ∈ 此集」為準(system-tolerant)。
 */
export const CMS_LEVEL_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/CMSLevel';
export const CMS_LEVEL_CODES = [
  'CMSLevel-65e99b13', // 第1a級
  'CMSLevel-7f3758e8', // 第1b級
  'CMSLevel-bdb275b1', // 第1級
  'CMSLevel-bb354cd8', // 第2級
  'CMSLevel-35391cce', // 第3級
  'CMSLevel-4b229d07', // 第4級
  'CMSLevel-9dfbd439', // 第5級
  'CMSLevel-fcf84f56', // 第6級
  'CMSLevel-45953cd8', // 第7級
  'CMSLevel-0ba5d672', // 第8級
] as const;

/**
 * Lane-G 已驗之 6 個公開量表「結構性總分值域」(公開工具已發表上下界，**非臨床判讀切點**)。
 * 皆為整數型總分 (valueType=int)；驗證模型與 barthel 相同(單一 value[x]、僅 valueQuantity/valueInteger、越界→400)。
 * ⚠️ 僅結構性上下界；**不含任何臨床門檻/切點**(切點為 L 級，列 residual、回 Wilson)。
 * 28 個 residual 量表官方表單未到、valueType=null，本輪不做值域(不臆造)。
 */
export const IADL_CODE = 'iadl';
export const IADL_RANGE = { min: 0, max: 8 } as const; // 工具性日常生活活動 ADL(IADL) 總分 0–8
export const SPMSQ_CODE = 'spmsq';
export const SPMSQ_RANGE = { min: 0, max: 10 } as const; // 簡易心智狀態問卷(SPMSQ) 錯誤題數 0–10
export const AD8_CODE = 'ad8';
export const AD8_RANGE = { min: 0, max: 8 } as const; // 極早期失智症篩檢(AD8) 總分 0–8
export const GDS15_CODE = 'gds15';
export const GDS15_RANGE = { min: 0, max: 15 } as const; // 老年憂鬱量表簡式(GDS-15) 總分 0–15
export const EAT10_CODE = 'eat10';
export const EAT10_RANGE = { min: 0, max: 40 } as const; // 吞嚥篩檢(EAT-10) 總分 0–40
export const PAIN_CODE = 'pain';
export const PAIN_RANGE = { min: 0, max: 10 } as const; // 疼痛數字量表(NRS) 0–10

/** 數值型評估值域表(單一真相)：code → { label, range }；驗證層以此 dispatch 做整數值域硬擋，避免 6 份重複程式。 */
export interface NumericAssessmentDomain {
  readonly label: string;
  readonly range: { readonly min: number; readonly max: number };
}
export const NUMERIC_ASSESSMENT_DOMAINS: Readonly<Record<string, NumericAssessmentDomain>> = {
  [BARTHEL_CODE]: { label: 'Barthel 巴氏量表', range: BARTHEL_RANGE },
  [IADL_CODE]: { label: 'IADL 工具性日常生活活動量表', range: IADL_RANGE },
  [SPMSQ_CODE]: { label: 'SPMSQ 簡易心智狀態問卷', range: SPMSQ_RANGE },
  [AD8_CODE]: { label: 'AD8 極早期失智症篩檢', range: AD8_RANGE },
  [GDS15_CODE]: { label: 'GDS-15 老年憂鬱量表(簡式)', range: GDS15_RANGE },
  [EAT10_CODE]: { label: 'EAT-10 吞嚥篩檢量表', range: EAT10_RANGE },
  [PAIN_CODE]: { label: 'Pain 疼痛數字量表', range: PAIN_RANGE },
} as const;

/**
 * 本輪支援的評估型別碼：巴氏 + CMS 照顧管理等級 + Lane-G 6 個公開量表(結構性值域)。
 * 其餘 28 個 residual 量表官方表單未到，不納入(不臆造值域)。
 */
export const SUPPORTED_ASSESSMENT_CODES = [
  BARTHEL_CODE,
  CMS_CODE,
  IADL_CODE,
  SPMSQ_CODE,
  AD8_CODE,
  GDS15_CODE,
  EAT10_CODE,
  PAIN_CODE,
] as const;

/** 建構 Observation.code 的一個 coding（AssessmentType system）。 */
export function assessmentCoding(code: string): { system: string; code: string } {
  return { system: ASSESSMENT_SYSTEM, code };
}
