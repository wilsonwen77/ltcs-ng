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

/** 本輪(Batch3 v1)支援的評估型別碼（僅巴氏 + CMS 照顧管理等級；其餘表後續批次）。 */
export const SUPPORTED_ASSESSMENT_CODES = [BARTHEL_CODE, CMS_CODE] as const;

/** 建構 Observation.code 的一個 coding（AssessmentType system）。 */
export function assessmentCoding(code: string): { system: string; code: string } {
  return { system: ASSESSMENT_SYSTEM, code };
}
