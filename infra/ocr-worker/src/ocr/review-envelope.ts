import type { MedicationOcrStoredResult } from './pipeline';

const HANDLE_RE = /^[a-f0-9]{64}$/;

export interface MedicationReviewEnvelope {
  jobId: string;
  tenant: string;
  sourceHandle: string;
  textHandle: string;
  status: 'needs-review';
  confidence?: number;
  autoAdoptCount: number;
  reviewCount: number;
}

export interface PharmacistOcrStatusHandoff {
  jobId: string;
  state: 'needs-review';
  sourceHandle: string;
  textHandle: string;
  reviewRequired: true;
  fhirWrite: 'blocked-until-pharmacist-confirmation';
}

/**
 * OCR 與 BFF／工作台之間的最小交接資料；只傳 opaque handle 與統計，不傳原文或欄位內容。
 * reviewRequired 即使被上游錯誤改成 false 也必須拒絕，避免繞過人工覆核。
 */
export function toMedicationReviewEnvelope(result: MedicationOcrStoredResult, sourceHandle: string): MedicationReviewEnvelope {
  if (!HANDLE_RE.test(sourceHandle) || !HANDLE_RE.test(result.textHandle)) throw new Error('LTCS-OCR-018 invalid review handle');
  if (result.reviewRequired !== true) throw new Error('LTCS-OCR-030 OCR result must require pharmacist review');
  if (!Number.isInteger(result.autoAdoptCount) || result.autoAdoptCount < 0 || !Number.isInteger(result.reviewCount) || result.reviewCount < 0) {
    throw new Error('LTCS-OCR-030 invalid review counts');
  }
  return {
    jobId: result.jobId,
    tenant: result.tenant,
    sourceHandle,
    textHandle: result.textHandle,
    status: 'needs-review',
    ...(result.confidence === undefined ? {} : { confidence: result.confidence }),
    autoAdoptCount: result.autoAdoptCount,
    reviewCount: result.reviewCount,
  };
}

/** 將地端 worker 結果轉成 BFF 可接收的最小 status；不含 OCR 原文或結構化欄位。 */
export function toPharmacistOcrStatusHandoff(result: MedicationOcrStoredResult, sourceHandle: string): PharmacistOcrStatusHandoff {
  const envelope = toMedicationReviewEnvelope(result, sourceHandle);
  return { jobId: envelope.jobId, state: 'needs-review', sourceHandle: envelope.sourceHandle, textHandle: envelope.textHandle, reviewRequired: true, fhirWrite: 'blocked-until-pharmacist-confirmation' };
}
