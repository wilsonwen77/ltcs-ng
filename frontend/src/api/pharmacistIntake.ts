import { API_BASE } from '../config';

export type PharmacistDocumentType = '藥袋' | '處方箋' | '其他紙本';
export interface LocalSourceDescriptor { kind: 'local-file'; handle: string; mimeType: string; bytes: number; expiresAt: string; }
export interface IntakeReceipt { status: 'needs-review'; documentType: PharmacistDocumentType; source: LocalSourceDescriptor; externalProvider: 'blocked'; fhirWrite: 'blocked-until-pharmacist-confirmation'; }
export type OcrStatus = 'queued' | 'processing' | 'needs-review' | 'failed' | 'unknown';
export interface OcrStatusReceipt { jobId: string; state: OcrStatus; found?: boolean; sourceHandle?: string; textHandle?: string; reviewRequired?: true; fhirWrite: 'blocked-until-pharmacist-confirmation'; }

/** 只送本機 OCR 代理產生的 opaque descriptor；瀏覽器不自行偽造 handle，也不上傳原圖到 BFF。 */
export async function registerPharmacistIntake(documentType: PharmacistDocumentType, source: LocalSourceDescriptor): Promise<IntakeReceipt> {
  if (!/^[a-f0-9]{64}$/.test(source.handle) || source.kind !== 'local-file') throw new Error('pharmacist intake: invalid local source handle');
  const res = await fetch(`${API_BASE}/pharmacy-workbench/intake/register`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ documentType, source }) });
  if (!res.ok) throw new Error(`pharmacist intake: ${res.status}`);
  const body = await res.json() as IntakeReceipt;
  if (body.status !== 'needs-review' || body.externalProvider !== 'blocked' || body.fhirWrite !== 'blocked-until-pharmacist-confirmation') throw new Error('pharmacist intake: unsafe receipt');
  return body;
}

export async function getPharmacistOcrStatus(jobId: string): Promise<OcrStatusReceipt> {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(jobId)) throw new Error('pharmacist OCR status: invalid job id');
  const res = await fetch(`${API_BASE}/pharmacy-workbench/intake/ocr-status?jobId=${encodeURIComponent(jobId)}`, { credentials: 'include', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`pharmacist OCR status: ${res.status}`);
  const body = await res.json() as OcrStatusReceipt;
  if (body.jobId !== jobId || !['queued', 'processing', 'needs-review', 'failed', 'unknown'].includes(body.state) || body.fhirWrite !== 'blocked-until-pharmacist-confirmation') throw new Error('pharmacist OCR status: unsafe receipt');
  return body;
}
