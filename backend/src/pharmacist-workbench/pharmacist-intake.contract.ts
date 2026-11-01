import { BadRequestException } from '@nestjs/common';

export const PHARMACIST_DOCUMENT_TYPES = ['藥袋', '處方箋', '其他紙本'] as const;
export type PharmacistDocumentType = (typeof PHARMACIST_DOCUMENT_TYPES)[number];

const HANDLE_RE = /^[a-f0-9]{64}$/;
const MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_SOURCE_BYTES = 7_000_000;
const MAX_TTL_MS = 15 * 60 * 1000;

export interface PharmacistIntakeRequest {
  documentType: PharmacistDocumentType;
  source: {
    kind: 'local-file';
    handle: string;
    mimeType: string;
    bytes: number;
    expiresAt: string;
  };
}

export interface PharmacistIntakeReceipt {
  status: 'needs-review';
  documentType: PharmacistDocumentType;
  source: PharmacistIntakeRequest['source'];
  externalProvider: 'blocked';
  fhirWrite: 'blocked-until-pharmacist-confirmation';
}

/**
 * 只接收 OCR worker 的本機來源 descriptor；不接檔案路徑、影像內容或 OCR 全文。
 * 這個契約只建立人工覆核工作項目，絕不直接寫入 FHIR。
 */
export function registerPharmacistIntake(body: unknown, now = Date.now()): PharmacistIntakeReceipt {
  if (!body || typeof body !== 'object') throw new BadRequestException('intake body must be an object');
  const value = body as Record<string, unknown>;
  if (!PHARMACIST_DOCUMENT_TYPES.includes(value.documentType as PharmacistDocumentType)) {
    throw new BadRequestException('documentType must be 藥袋、處方箋或其他紙本');
  }
  if (!value.source || typeof value.source !== 'object') throw new BadRequestException('source descriptor is required');
  const source = value.source as Record<string, unknown>;
  if (source.kind !== 'local-file') throw new BadRequestException('source.kind must be local-file');
  if (typeof source.handle !== 'string' || !HANDLE_RE.test(source.handle)) throw new BadRequestException('source.handle must be a 64-hex opaque handle');
  if (typeof source.mimeType !== 'string' || !MIME_TYPES.has(source.mimeType)) throw new BadRequestException('source.mimeType is not allowed');
  if (typeof source.bytes !== 'number' || !Number.isInteger(source.bytes) || source.bytes <= 0 || source.bytes > MAX_SOURCE_BYTES) {
    throw new BadRequestException('source.bytes is outside the allowed range');
  }
  if (typeof source.expiresAt !== 'string') throw new BadRequestException('source.expiresAt is required');
  const expiry = Date.parse(source.expiresAt);
  if (!Number.isFinite(expiry) || expiry <= now || expiry > now + MAX_TTL_MS) throw new BadRequestException('source.expiresAt is expired or exceeds the 15-minute TTL');
  return {
    status: 'needs-review',
    documentType: value.documentType as PharmacistDocumentType,
    source: {
      kind: 'local-file',
      handle: source.handle,
      mimeType: source.mimeType,
      bytes: source.bytes,
      expiresAt: source.expiresAt,
    },
    externalProvider: 'blocked',
    fhirWrite: 'blocked-until-pharmacist-confirmation',
  };
}
