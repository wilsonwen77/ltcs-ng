import type { MedicationOcrStoredResult } from './pipeline';
import { toPharmacistOcrStatusHandoff } from './review-envelope';

export interface StatusReporterFetch { (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ ok: boolean; status: number }>; }

/** 將地端 OCR 結果回報 BFF；只送 opaque handles／needs-review，失敗由 caller 記錄並保留 worker 結果。 */
export async function reportPharmacistOcrStatus(baseUrl: string, result: MedicationOcrStoredResult, sourceHandle: string, fetcher: StatusReporterFetch = fetch as unknown as StatusReporterFetch): Promise<void> {
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error('LTCS-OCR-031 status URL 無效');
  const body = toPharmacistOcrStatusHandoff(result, sourceHandle);
  const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/pharmacy-workbench/intake/ocr-status`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`LTCS-OCR-032 status 回報失敗：HTTP ${response.status}`);
}
