import { API_BASE } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { NHI_SYSTEM, type DrugBinding } from './medication';

/** 用藥護理類別（Tier 1）：護理人員／藥師，對應後端 careType。 */
export type CareType = 'nursing-care' | 'pharmacist-care';

export interface MedicationOrderInput {
  careType?: CareType;
  requesterId?: string;
  dosageText?: string;
}

export interface VerifiedMedicationRequest {
  id: string;
  patientId: string;
  nhiCode: string;
}

interface Coding { system?: unknown; code?: unknown }
interface MedicationRequestResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  intent?: unknown;
  subject?: { reference?: unknown };
  medicationCodeableConcept?: { coding?: Coding[] };
}

function safePathId(value: unknown): value is string {
  return isServerAssignedId(value) && value !== '.' && value !== '..';
}

function selectedNhiCode(binding: DrugBinding): string {
  const matching = binding.coding.filter(
    (coding) => coding.system === NHI_SYSTEM && typeof coding.code === 'string' && coding.code.trim() !== '',
  );
  if (matching.length !== 1) throw new Error('medication request: 健保碼綁定無效');
  return matching[0].code.trim();
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`medication request: ${action} ${res.status}，未確認落地`);
  try {
    return await res.json();
  } catch {
    throw new Error(`medication request: ${action} 回應無效，未確認落地`);
  }
}

function verifyResource(
  value: unknown,
  patientId: string,
  nhiCode: string,
  expectedId?: string,
): MedicationRequestResource & { id: string } {
  if (!value || typeof value !== 'object') throw new Error('medication request: 未確認落地（回應無效）');
  const row = value as MedicationRequestResource;
  if (row.resourceType !== 'MedicationRequest') throw new Error('medication request: resourceType 不一致');
  if (!safePathId(row.id)) throw new Error('medication request: server id 無效');
  if (row.status !== 'active') throw new Error('medication request: 讀回狀態不是 active');
  if (row.intent !== 'order') throw new Error('medication request: 讀回 intent 不是 order');
  if (expectedId !== undefined && row.id !== expectedId) throw new Error('medication request: 讀回 id 不一致');
  if (row.subject?.reference !== `Patient/${patientId}`) throw new Error('medication request: 讀回病人不一致');
  const codings = Array.isArray(row.medicationCodeableConcept?.coding) ? row.medicationCodeableConcept!.coding! : [];
  if (!codings.some((coding) => coding.system === NHI_SYSTEM && coding.code === nhiCode)) {
    throw new Error('medication request: 讀回健保碼不一致');
  }
  return row as MedicationRequestResource & { id: string };
}

/** 產生 Idempotency-Key（優先用瀏覽器 crypto.randomUUID，退回時間戳+亂數）。 */
function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `mrq-${c.randomUUID()}`;
  return `mrq-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function verifyPatientExists(patientId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/fhir/Patient/${encodeURIComponent(patientId)}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/fhir+json' },
  });
  const value = await responseJson(res, 'Patient GET');
  const row = (value ?? {}) as { resourceType?: unknown; id?: unknown };
  if (row.resourceType !== 'Patient' || row.id !== patientId) {
    throw new Error('medication request: 個案 Patient 不一致');
  }
}

/**
 * 開立「用藥護理」醫囑（Tier 1：護理人員／藥師）。後端以 Idempotency-Key 做 exactly-once（同藥可用新 key 重開＝續方）；
 * 回應後以 server id 再讀一次驗證，只有病人/狀態/intent/健保碼全一致才回成功。失敗一律丟。
 */
export async function createAndVerifyMedicationRequest(
  patientId: string,
  binding: DrugBinding,
  input: MedicationOrderInput = {},
  onPostStart?: () => void,
): Promise<VerifiedMedicationRequest> {
  if (!isOpaquePatientId(patientId)) throw new Error('medication request: 個案識別碼無效');
  const nhiCode = selectedNhiCode(binding);
  await verifyPatientExists(patientId);
  const body: Record<string, unknown> = { patientId, nhiCode };
  if (input.careType) body.careType = input.careType;
  if (input.requesterId) body.requesterId = input.requesterId;
  if (input.dosageText && input.dosageText.trim() !== '') body.dosageText = input.dosageText.trim();

  onPostStart?.();
  const createdRes = await fetch(`${API_BASE}/medication/requests`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify(body),
  });
  const result = await responseJson(createdRes, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) {
    throw new Error('medication request: POST 回應無效，未確認落地');
  }
  const created = verifyResource((result as { resource: unknown }).resource, patientId, nhiCode);

  const readRes = await fetch(
    `${API_BASE}/fhir/MedicationRequest/${encodeURIComponent(created.id)}`,
    { method: 'GET', credentials: 'include', headers: { Accept: 'application/fhir+json' } },
  );
  verifyResource(await responseJson(readRes, 'GET'), patientId, nhiCode, created.id);
  return { id: created.id, patientId, nhiCode };
}
