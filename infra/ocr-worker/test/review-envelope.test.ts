import { describe, expect, it } from 'vitest';
import { toMedicationReviewEnvelope, toPharmacistOcrStatusHandoff } from '../src/ocr/review-envelope';

const base = {
  jobId: 'job-1', tenant: 'tenant-A', provider: 'tesseract-local', textHandle: 'b'.repeat(64), reviewRequired: true,
  autoAdoptCount: 1, reviewCount: 2, confidence: 0.91,
};

describe('medication OCR review envelope', () => {
  it('只產生 opaque handles 與覆核摘要，不含 OCR 原文', () => {
    const envelope = toMedicationReviewEnvelope(base, 'a'.repeat(64));
    expect(envelope).toEqual({ jobId: base.jobId, tenant: base.tenant, textHandle: base.textHandle, sourceHandle: 'a'.repeat(64), status: 'needs-review', confidence: base.confidence, autoAdoptCount: base.autoAdoptCount, reviewCount: base.reviewCount });
    expect(envelope).not.toHaveProperty('text');
    expect(envelope).not.toHaveProperty('fields');
  });

  it('拒絕任何繞過人工覆核的結果或非法 handle', () => {
    expect(() => toMedicationReviewEnvelope({ ...base, reviewRequired: false }, 'a'.repeat(64))).toThrow('LTCS-OCR-030');
    expect(() => toMedicationReviewEnvelope(base, 'path/to/file')).toThrow('LTCS-OCR-018');
  });

  it('產生 BFF 可接收的 needs-review status，維持 FHIR blocked', () => {
    const status = toPharmacistOcrStatusHandoff(base, 'a'.repeat(64));
    expect(status).toEqual({ jobId: 'job-1', state: 'needs-review', sourceHandle: 'a'.repeat(64), textHandle: 'b'.repeat(64), reviewRequired: true, fhirWrite: 'blocked-until-pharmacist-confirmation' });
    expect(status).not.toHaveProperty('text');
    expect(status).not.toHaveProperty('fields');
  });
});
