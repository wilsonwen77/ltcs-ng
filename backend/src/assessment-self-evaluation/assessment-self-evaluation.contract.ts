/**
 * 機構評鑑自評表的記錄骨架（非紅線）。
 * 只保存服務類型、四大項、題目、答案、狀態與證據參照；不寫官方配分、金額或合格判定。
 */
export const SELF_EVALUATION_PROFILE =
  'https://fhir.ltcs-ng.tw/StructureDefinition/LtcsAssessmentSelfEvaluation';
export const SELF_EVALUATION_QUESTIONNAIRE =
  'https://fhir.ltcs-ng.tw/Questionnaire/ltcs-facility-self-evaluation';
export const SELF_EVALUATION_IDEMPOTENCY_SYSTEM =
  'https://ltcs-ng.tw/fhir/assessment-self-evaluation-idempotency';
export const SELF_EVALUATION_EXTENSION_SYSTEM =
  'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-assessment-self-evaluation';

export const SELF_EVALUATION_SERVICE_TYPES = ['home', 'community', 'residential'] as const;
export type SelfEvaluationServiceType = (typeof SELF_EVALUATION_SERVICE_TYPES)[number];
export const SELF_EVALUATION_SECTIONS = [
  'management',
  'professional-care',
  'safety-environment',
  'rights',
] as const;
export type SelfEvaluationSection = (typeof SELF_EVALUATION_SECTIONS)[number];
export const SELF_EVALUATION_STATUSES = ['in-progress', 'completed'] as const;
export type SelfEvaluationStatus = (typeof SELF_EVALUATION_STATUSES)[number];

export interface SubmitSelfEvaluationBody {
  serviceType?: unknown;
  section?: unknown;
  questionCode?: unknown;
  questionText?: unknown;
  answer?: unknown;
  status?: unknown;
  evidenceRefs?: unknown;
}
