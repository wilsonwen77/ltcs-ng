import { API_BASE } from '../config';
import { isOpaquePatientId, isServerAssignedId } from './fhir';
import { NHI_SYSTEM, type DrugBinding } from './medication';

interface Coding {
  system?: unknown;
  code?: unknown;
  display?: unknown;
}

interface MedicationStatementResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  subject?: { reference?: unknown };
  medicationCodeableConcept?: { coding?: Coding[] };
}

export interface VerifiedMedicationStatement {
  id: string;
  patientId: string;
  nhiCode: string;
}

function safePathId(value: unknown): value is string {
  return isServerAssignedId(value) && value !== '.' && value !== '..';
}

function selectedNhiCode(binding: DrugBinding): string {
  const matching = binding.coding.filter(
    (coding) => coding.system === NHI_SYSTEM && typeof coding.code === 'string' && coding.code.trim() !== '',
  );
  if (matching.length !== 1) throw new Error('medication statement: 健保碼綁定無效');
  return matching[0].code.trim();
}

function verifyResource(
  value: unknown,
  patientId: string,
  nhiCode: string,
  expectedId?: string,
): MedicationStatementResource & { id: string } {
  if (!value || typeof value !== 'object') throw new Error('medication statement: 未確認落地（回應無效）');
  const row = value as MedicationStatementResource;
  if (row.resourceType !== 'MedicationStatement') {
    throw new Error('medication statement: 未確認落地（resourceType 不一致）');
  }
  if (!safePathId(row.id)) throw new Error('medication statement: server id 無效，未確認落地');
  if (row.status !== 'active') {
    throw new Error('medication statement: 讀回狀態不是 active，未確認落地');
  }
  if (expectedId !== undefined && row.id !== expectedId) {
    throw new Error('medication statement: 讀回 id 不一致，未確認落地');
  }
  if (row.subject?.reference !== `Patient/${patientId}`) {
    throw new Error('medication statement: 讀回病人不一致，未確認落地');
  }
  const codings = Array.isArray(row.medicationCodeableConcept?.coding)
    ? row.medicationCodeableConcept!.coding!
    : [];
  if (!codings.some((coding) => coding.system === NHI_SYSTEM && coding.code === nhiCode)) {
    throw new Error('medication statement: 讀回健保碼不一致，未確認落地');
  }
  return row as MedicationStatementResource & { id: string };
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`medication statement: ${action} ${res.status}，未確認落地`);
  try {
    return await res.json();
  } catch {
    throw new Error(`medication statement: ${action} 回應無效，未確認落地`);
  }
}

async function verifyPatientExists(patientId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/fhir/Patient/${encodeURIComponent(patientId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/fhir+json' },
  });
  const value = await responseJson(res, 'Patient GET');
  if (!value || typeof value !== 'object') {
    throw new Error('medication statement: 個案 Patient 回應無效');
  }
  const row = value as { resourceType?: unknown; id?: unknown };
  if (row.resourceType !== 'Patient' || row.id !== patientId) {
    throw new Error('medication statement: 個案 Patient 不一致');
  }
}

interface ActiveListResponse { patientId?: unknown; total?: unknown; entries?: unknown }

/**
 * 列個案現有 active 用藥的健保碼（供快選「個案在用優先」排序）。唯讀 GET /medication/statements/active。
 * 後端已做 patient-scope／租戶／compartment 隔離；前端再防禦性只收 active＋subject=本病人，抽 NHI_SYSTEM code 去重。
 * 失敗一律丟（呼叫端可降級為空優先，不阻斷快選）。
 */
export async function listActiveMedicationNhiCodes(patientId: string): Promise<string[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('medication statement: 個案識別碼無效');
  const res = await fetch(
    `${API_BASE}/medication/statements/active?patientId=${encodeURIComponent(patientId)}`,
    { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } },
  );
  const value = await responseJson(res, 'active GET');
  const body = (value ?? {}) as ActiveListResponse;
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const codes = new Set<string>();
  for (const entry of entries) {
    const row = entry as MedicationStatementResource;
    if (row?.resourceType !== 'MedicationStatement' || row.status !== 'active') continue;
    if (row.subject?.reference !== `Patient/${patientId}`) continue;
    const codings = Array.isArray(row.medicationCodeableConcept?.coding) ? row.medicationCodeableConcept!.coding! : [];
    for (const coding of codings) {
      if (coding.system === NHI_SYSTEM && typeof coding.code === 'string' && coding.code.trim() !== '') {
        codes.add(coding.code.trim());
      }
    }
  }
  return [...codes];
}

/**
 * 專用後端以 tenant+patient+NHI code 做原子條件式建立；回應後仍以 server id 再讀一次。
 * 只有 patient、id 與健保碼完全一致才回成功。
 */
export async function createAndVerifyMedicationStatement(
  patientId: string,
  binding: DrugBinding,
  onPostStart?: () => void,
): Promise<VerifiedMedicationStatement> {
  if (!isOpaquePatientId(patientId)) throw new Error('medication statement: 個案識別碼無效');
  const nhiCode = selectedNhiCode(binding);
  // 先經 BFF 讀回 Patient；BFF 會執行目前租戶的逐資源授權。不存在、跨租戶或 id 不同皆不 POST。
  await verifyPatientExists(patientId);
  const body = { patientId, nhiCode };

  onPostStart?.();
  const createdRes = await fetch(`${API_BASE}/medication/statements`, {
    method: 'POST',
    credentials: 'include',
    // 這是 BFF command JSON，不是直接送 FHIR resource；Nest 預設 JSON parser 只解析 application/json。
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await responseJson(createdRes, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) {
    throw new Error('medication statement: POST 回應無效，未確認落地');
  }
  const created = verifyResource((result as { resource: unknown }).resource, patientId, nhiCode);

  const readRes = await fetch(
    `${API_BASE}/fhir/MedicationStatement/${encodeURIComponent(created.id)}`,
    { method: 'GET', credentials: 'include', headers: { Accept: 'application/fhir+json' } },
  );
  verifyResource(await responseJson(readRes, 'GET'), patientId, nhiCode, created.id);
  return { id: created.id, patientId, nhiCode };
}
