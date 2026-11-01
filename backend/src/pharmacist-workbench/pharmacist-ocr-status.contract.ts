import { BadRequestException } from '@nestjs/common';

const HANDLE_RE = /^[a-f0-9]{64}$/;
const JOB_RE = /^[A-Za-z0-9._-]{1,128}$/;
const STATES = ['queued', 'processing', 'needs-review', 'failed'] as const;
export type PharmacistOcrState = (typeof STATES)[number];

export interface PharmacistOcrStatusReceipt {
  jobId: string;
  state: PharmacistOcrState;
  sourceHandle: string;
  textHandle?: string;
  reviewRequired: true;
  fhirWrite: 'blocked-until-pharmacist-confirmation';
}

/** 驗證 OCR worker 回傳的最小狀態；不持久化、不接收原文，供後續 durable registry 接線。 */
export function validatePharmacistOcrStatus(body: unknown): PharmacistOcrStatusReceipt {
  if (!body || typeof body !== 'object') throw new BadRequestException('ocr status body must be an object');
  const value = body as Record<string, unknown>;
  if (typeof value.jobId !== 'string' || !JOB_RE.test(value.jobId)) throw new BadRequestException('jobId is invalid');
  if (typeof value.state !== 'string' || !STATES.includes(value.state as PharmacistOcrState)) throw new BadRequestException('state is invalid');
  if (typeof value.sourceHandle !== 'string' || !HANDLE_RE.test(value.sourceHandle)) throw new BadRequestException('sourceHandle is invalid');
  if (value.reviewRequired !== true) throw new BadRequestException('OCR must remain reviewRequired=true');
  if ('text' in value || 'fields' in value || 'rawText' in value) throw new BadRequestException('OCR raw content is not accepted');
  if (value.textHandle !== undefined && (typeof value.textHandle !== 'string' || !HANDLE_RE.test(value.textHandle))) throw new BadRequestException('textHandle is invalid');
  return {
    jobId: value.jobId,
    state: value.state as PharmacistOcrState,
    sourceHandle: value.sourceHandle,
    ...(value.textHandle === undefined ? {} : { textHandle: value.textHandle as string }),
    reviewRequired: true,
    fhirWrite: 'blocked-until-pharmacist-confirmation',
  };
}
