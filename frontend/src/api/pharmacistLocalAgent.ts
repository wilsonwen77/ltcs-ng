import { OCR_LOCAL_AGENT_URL } from '../config';

export type LocalAgentDocumentType = '藥袋' | '處方箋' | '其他紙本';
export interface LocalAgentReceipt {
  jobId: string;
  status: 'queued';
  source: { kind: 'local-file'; handle: string; mimeType: string; bytes: number; expiresAt: string };
  externalProvider: 'blocked';
  fhirWrite: 'blocked-until-pharmacist-confirmation';
}

/** 將影像／PDF 只送 localhost 地端 agent；BFF、Redis、Gemini 都不接收原始位元組。 */
export async function enqueuePharmacistLocalFile(file: File, documentType: LocalAgentDocumentType): Promise<LocalAgentReceipt> {
  if (!OCR_LOCAL_AGENT_URL) throw new Error('pharmacist local OCR agent 未設定');
  if (!file || file.size <= 0 || file.size > 7_000_000) throw new Error('紙本檔案大小須為 1–7MB');
  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) throw new Error('紙本格式不支援');
  const res = await fetch(`${OCR_LOCAL_AGENT_URL.replace(/\/$/, '')}/v1/intake`, {
    method: 'POST',
    headers: { 'Content-Type': file.type, 'X-LTCS-Document-Type': documentType === '藥袋' ? 'medication-bag' : documentType === '處方箋' ? 'prescription' : 'other' },
    body: file,
  });
  if (!res.ok) throw new Error(`本機 OCR agent 回應 ${res.status}`);
  const body = await res.json() as Partial<LocalAgentReceipt>;
  if (body.status !== 'queued' || body.externalProvider !== 'blocked' || body.fhirWrite !== 'blocked-until-pharmacist-confirmation' || body.source?.kind !== 'local-file') throw new Error('本機 OCR agent 回應不安全');
  return body as LocalAgentReceipt;
}
