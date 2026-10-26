// Batch3 開案後評估送出：對齊 backend——評估走通用 FHIR Observation CRUD（POST /fhir/Observation），
// 無獨立 /assessment 端點。Barthel=valueQuantity(0–100 'score')、CMS=valueCodeableConcept(CMSLevel 碼)。
// 🔴 Gate#11 fail-closed：失敗一律拋錯、不假成功；caseId 與回應 id 皆過 opaque 守衛（防真名進 URL/log）。
// 🔴 D3（控制中樞凍結）：disabilityDegree 後端無對應碼 → 本輪不送（不捏造碼）。
import { API_BASE } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { newIdempotencyKey } from './intake';
import {
  ASSESSMENT_SYSTEM, BARTHEL_CODE, CMS_CODE, CMS_LEVEL_SYSTEM, cmsLevelCode,
} from '../data/assessmentCodes';
import { barthelTotal, isAssessmentValid } from '../state/useAssessmentForm';
import type { AssessmentForm } from '../state/useAssessmentForm';

export { newIdempotencyKey };

export interface AssessmentResult {
  created: boolean;
  observationIds: string[];
}

function today(): string {
  // 🔴 明確臺北臨床日期（en-CA→YYYY-MM-DD）；避免 UTC toISOString 在凌晨把評估落到前一天。
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
}

/** 送出評估：caseId 須為 opaque；建 Barthel(＋CMS) Observation 到 /fhir/Observation。 */
export async function submitAssessment(
  caseId: string,
  form: AssessmentForm,
  idempotencyKey: string,
): Promise<AssessmentResult> {
  if (!isOpaquePatientId(caseId)) throw new Error('assessment: 綁定個案 id 非合法識別碼');
  if (!isAssessmentValid(form)) throw new Error('assessment: 表單未通過驗證');
  const subject = { reference: `Patient/${caseId}` };
  const eff = today();

  // 送出清單：Barthel 必送；CMS 於有選取時送（碼查不到→拋，不捏造）。
  const posts: { suffix: string; body: Record<string, unknown> }[] = [
    {
      suffix: 'barthel',
      body: {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: BARTHEL_CODE }] },
        subject,
        valueQuantity: { value: barthelTotal(form), unit: 'score' },
        effectiveDateTime: eff,
      },
    },
  ];
  if (form.cmsLevel) {
    const code = cmsLevelCode(form.cmsLevel);
    if (!code) throw new Error('assessment: CMS 等級碼未對齊 SSOT（不捏造碼）');
    posts.push({
      suffix: 'cms',
      body: {
        resourceType: 'Observation', status: 'final',
        code: { coding: [{ system: ASSESSMENT_SYSTEM, code: CMS_CODE }] },
        subject,
        valueCodeableConcept: { coding: [{ system: CMS_LEVEL_SYSTEM, code }] },
        effectiveDateTime: eff,
      },
    });
  }

  const ids: string[] = [];
  for (const p of posts) {
    const res = await fetch(`${API_BASE}/fhir/Observation`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/fhir+json',
        Accept: 'application/fhir+json',
        'Idempotency-Key': `${idempotencyKey}:${p.suffix}`, // 每資源獨立冪等鍵
      },
      body: JSON.stringify(p.body),
    });
    if (!res.ok) throw new Error(`assessment ${p.suffix} ${res.status}`); // fail-closed
    const data = (await res.json()) as { id?: unknown };
    if (!isServerAssignedId(data.id)) throw new Error('assessment: 回應 Observation id 非合法識別碼');
    ids.push(data.id);
  }
  return { created: true, observationIds: ids };
}
