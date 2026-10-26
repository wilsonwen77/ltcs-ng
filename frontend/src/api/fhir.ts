// FHIR R4 Patient / Observation -> 領域模型 的最小映射（PoC）。
// 真實後端回傳 FHIR Bundle 時由此轉換；mock 路徑不經過這裡。
import type { PatientCase, Observation, Subsystem } from '../types';
import { DISPLAY_MASK_NAMES } from '../config';

// 🔴 去敏鐵規（整合 task 1 分層裁定＋Stage4 F4）：前端守衛只做「語法層」——以 anchored 字符集白名單防 URL 注入／路徑穿越。
//    「id 不得是真名」屬「語意層」，由後端 opaque token 鑄造＋patient-compartment（非本人一律 403）保證；
//    前端不以正則辨識名字——pat-A1（合法 seed id）與 pat-AliceWang 語法上無法乾淨區分，硬分必誤傷合法 id 或漏網（打地鼠）。
//    id-space 分離（Codex Major）＋各自字元集：
//      - isOpaquePatientId：病患個案 id＝pat-<英數>（seed，{1,60}）、純數字（HAPI）、或 UUID 外形；
//        pat- 分支不含 . /「斜線」/底線/CJK → 病患 id 不會把點號/路徑字元帶進查詢 URL。
//      - isServerAssignedId：資源回應 id（Observation/CarePlan/Schedule）＝FHIR id 字元集 [A-Za-z0-9-.]{1,64}
//        （含 . 與起首 -，FHIR R4 合法；避免誤拒後端合法資源 id）；不假設純數字。
//    兩者總長 ≤64（對齊 FHIR id 上限；PATIENT_ID 的 pat- 佔 4 → 後綴 ≤60），防異常長 id。
//    ⚠️ 殘留（Stage4 delta）：資源回應 id 目前僅作「驗證」用、未拼入資源路徑；若未來放入 URL path，
//       '.'/'..' 經 encodeURIComponent 仍為 '.'/'..'，須另行路徑穿越防護（不可僅靠本字元集）。
const SERVER_ASSIGNED_ID = /^[A-Za-z0-9\-.]{1,64}$/;
const PATIENT_ID =
  /^(?:pat-[A-Za-z0-9]{1,60}|\d{1,64}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** 資源回應 id 守衛（語法層）：FHIR id 字元集 [A-Za-z0-9-.]{1,64}，非病患專屬；語意由後端把關。 */
export function isServerAssignedId(id: unknown): id is string {
  return typeof id === 'string' && SERVER_ASSIGNED_ID.test(id);
}
/** 病患個案 id 守衛（語法層）：pat-<英數>、純數字、或 UUID 外形；防注入/穿越，不辨識真名（語意歸後端 compartment）。 */
export function isOpaquePatientId(id: unknown): id is string {
  return typeof id === 'string' && PATIENT_ID.test(id);
}

/** 姓名顯示遮罩（隱私優先）：保留姓、其餘以 ○ 遮罩；空值回「（去敏）」。授權全覽可關閉。 */
export function maskName(name?: string | null): string {
  const n = (name || '').trim();
  if (!n) return '（去敏）';
  if (!DISPLAY_MASK_NAMES) return n;
  const chars = [...n];
  // 🔒 去敏鐵規（Codex R 退修採納 M2）：單字名若原樣回傳＝完整洩漏，故全遮。
  if (chars.length <= 1) return '○';
  return chars[0] + '○'.repeat(chars.length - 1);
}

interface FhirCoding { system?: string; code?: string; display?: string }
interface FhirCodeableConcept { coding?: FhirCoding[]; text?: string }
interface FhirResource { resourceType: string; [k: string]: unknown }

interface FhirPatient extends FhirResource {
  resourceType: 'Patient';
  id?: string;
  name?: { text?: string; family?: string; given?: string[] }[];
  gender?: string;
  birthDate?: string;
  active?: boolean;
  // PoC：子系統與床號以 extension / managingOrganization 承載（契約待凍結）
  extension?: { url: string; valueString?: string }[];
}

interface FhirObservation extends FhirResource {
  resourceType: 'Observation';
  code?: FhirCodeableConcept;
  effectiveDateTime?: string;
  valueString?: string;
  valueQuantity?: { value?: number; unit?: string };
  valueCodeableConcept?: FhirCodeableConcept;
}

const EXT = 'https://ltcs-ng.example/fhir/StructureDefinition';

function ext(p: FhirPatient, name: string): string | undefined {
  return p.extension?.find((e) => e.url === `${EXT}/${name}`)?.valueString;
}

function ageFromBirthDate(birthDate?: string): number | null {
  if (!birthDate) return null;
  const b = new Date(birthDate);
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) a -= 1;
  return a;
}

export function observationToDomain(o: FhirObservation): Observation {
  const code = o.code?.coding?.[0]?.code || o.code?.text || 'unknown';
  const display = o.code?.coding?.[0]?.display || o.code?.text || code;
  let value = o.valueString || '';
  if (!value && o.valueQuantity) {
    value = `${o.valueQuantity.value ?? ''} ${o.valueQuantity.unit ?? ''}`.trim();
  }
  if (!value && o.valueCodeableConcept) {
    value = o.valueCodeableConcept.text || o.valueCodeableConcept.coding?.[0]?.display || '';
  }
  return { code, display, value, effective: (o.effectiveDateTime || '').slice(0, 10) };
}

export function patientToDomain(p: FhirPatient, observations: FhirObservation[] = []): PatientCase {
  const subsystem = (ext(p, 'subsystem') as Subsystem) || 'homecare';
  const statusLabel = p.active === false ? '已結案' : '服務中';
  return {
    id: p.id || '',
    subsystem,
    displayName: maskName(p.name?.[0]?.text || p.name?.[0]?.family),
    gender: (p.gender as PatientCase['gender']) || 'unknown',
    age: ageFromBirthDate(p.birthDate),
    bed: ext(p, 'bed') || null,
    cmsLevel: ext(p, 'cmsLevel') || null,
    status: p.active === false ? 'inactive' : 'active',
    statusLabel,
    agencyType: ext(p, 'agencyType') || '',
    conditions: [],
    disabilityDegree: ext(p, 'disabilityDegree') || null,
    livingStatus: ext(p, 'livingStatus') || null,
    language: ext(p, 'language') || null,
    welfare: ext(p, 'welfare') || null,
    primaryContactRelation: ext(p, 'primaryContactRelation') || null,
    lastAssessmentDate: observations[0] ? (observations[0].effectiveDateTime || '').slice(0, 10) : null,
    observations: observations.map(observationToDomain),
  };
}

// 從 FHIR Bundle (searchset) 取出指定型別資源
export function bundleEntries<T extends FhirResource>(bundle: unknown, resourceType: string): T[] {
  const entry = (bundle as { entry?: { resource?: FhirResource }[] })?.entry || [];
  return entry
    .map((e) => e.resource)
    .filter((r): r is T => !!r && r.resourceType === resourceType);
}
