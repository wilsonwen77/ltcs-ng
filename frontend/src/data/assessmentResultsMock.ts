// 評估結果 mock（FHIR Observation shape，對齊 backend 評估 CRUD）。
// 🔴 僅示範臨床量測；無真名/敏感個資。backend 好了由 api/assessmentResults.ts 換接真資料。
import { ASSESSMENT_SYSTEM, BARTHEL_CODE, CMS_CODE, CMS_LEVEL_SYSTEM } from './assessmentCodes';

function barthel(date: string, score: number) {
  return {
    resourceType: 'Observation', status: 'final',
    code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
    subject: { reference: 'Patient/pat-1' },
    valueQuantity: { value: score, unit: 'score' },
    effectiveDateTime: date,
  };
}
function cms(date: string, levelCode: string) {
  return {
    resourceType: 'Observation', status: 'final',
    code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
    subject: { reference: 'Patient/pat-1' },
    valueCodeableConcept: { coding: [{ system: CMS_LEVEL_SYSTEM, code: levelCode }] },
    effectiveDateTime: date,
  };
}

// 巴氏總分逐期進步、CMS 等級隨之下降（第5級→第4級）。
export const ASSESSMENT_RESULTS_MOCK: Record<string, unknown>[] = [
  barthel('2026-06-01', 55),
  barthel('2026-08-01', 70),
  barthel('2026-10-01', 85),
  cms('2026-06-01', 'CMSLevel-9dfbd439'), // 第5級
  cms('2026-10-01', 'CMSLevel-4b229d07'), // 第4級
];
