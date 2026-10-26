// 評估代碼「前端鏡像」。🔴 SSOT＝backend/src/assessment/assessment-codes.ts（只讀對齊、不改後端）。
// 跨 package 無法 import backend，故鏡像常數於此；以 drift 測鎖定與 backend 一致（碼漂移即紅）。
// 評估走通用 /fhir/Observation CRUD：Barthel=valueQuantity(0–100)、CMS=valueCodeableConcept(CMSLevel 碼)。

export const ASSESSMENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/AssessmentType';
export const BARTHEL_CODE = 'barthel';
export const CMS_CODE = 'cms';
export const BARTHEL_RANGE = { min: 0, max: 100 } as const;

export const CMS_LEVEL_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/CMSLevel';

/** CMSLevel 碼 ↔ 顯示（鏡像 backend 10 碼內容雜湊；display 為臨床資料、不進 i18n）。 */
export const CMS_LEVEL_MAP: { code: string; display: string }[] = [
  { code: 'CMSLevel-65e99b13', display: '第1a級' },
  { code: 'CMSLevel-7f3758e8', display: '第1b級' },
  { code: 'CMSLevel-bdb275b1', display: '第1級' },
  { code: 'CMSLevel-bb354cd8', display: '第2級' },
  { code: 'CMSLevel-35391cce', display: '第3級' },
  { code: 'CMSLevel-4b229d07', display: '第4級' },
  { code: 'CMSLevel-9dfbd439', display: '第5級' },
  { code: 'CMSLevel-fcf84f56', display: '第6級' },
  { code: 'CMSLevel-45953cd8', display: '第7級' },
  { code: 'CMSLevel-0ba5d672', display: '第8級' },
];

const DISPLAY_TO_CODE = new Map(CMS_LEVEL_MAP.map((m) => [m.display, m.code]));
const CODE_TO_DISPLAY = new Map(CMS_LEVEL_MAP.map((m) => [m.code, m.display]));

/** 顯示（第4級）→ CMSLevel 碼；未知回 null（fail-closed，不捏造碼）。 */
export function cmsLevelCode(display: string): string | null {
  return DISPLAY_TO_CODE.get(display) ?? null;
}
/** CMSLevel 碼 → 顯示；未知回 null。 */
export function cmsLevelDisplay(code: string): string | null {
  return CODE_TO_DISPLAY.get(code) ?? null;
}
