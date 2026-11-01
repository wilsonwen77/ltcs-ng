import { describe, expect, it, vi } from 'vitest';
import { reportPharmacistOcrStatus } from '../src/ocr/status-reporter';
const result = { jobId: 'job-1', tenant: 'tenant-A', provider: 'local-cpu', textHandle: 'b'.repeat(64), reviewRequired: true, autoAdoptCount: 0, reviewCount: 2 };
describe('OCR pharmacist status reporter', () => {
  it('posts only a needs-review envelope', async () => { const fetcher = vi.fn().mockResolvedValue({ ok: true, status: 201 }); await reportPharmacistOcrStatus('http://bff.test', result, 'a'.repeat(64), fetcher); const body = JSON.parse(fetcher.mock.calls[0][1].body); expect(body).toMatchObject({ jobId: 'job-1', state: 'needs-review', reviewRequired: true, fhirWrite: 'blocked-until-pharmacist-confirmation' }); expect(body).not.toHaveProperty('text'); expect(body).not.toHaveProperty('fields'); });
  it('fails closed on a non-http URL or rejected response', async () => { await expect(reportPharmacistOcrStatus('file:///unsafe', result, 'a'.repeat(64), vi.fn())).rejects.toThrow('LTCS-OCR-031'); await expect(reportPharmacistOcrStatus('http://bff.test', result, 'a'.repeat(64), vi.fn().mockResolvedValue({ ok: false, status: 503 }))).rejects.toThrow('LTCS-OCR-032'); });
});
