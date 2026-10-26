// FHIR R4 Patient / Observation -> 領域模型 的最小映射（PoC）。
// 真實後端回傳 FHIR Bundle 時由此轉換；mock 路徑不經過這裡。
import type { PatientCase, Observation, Subsystem } from '../types';
import { DISPLAY_MASK_NAMES } from '../config';

// 🔴 去敏鐵規：個案 id 進 URL 前必須是 opaque（僅英數底線連字號），擋真名(CJK)/空白/斜線/「.」「..」
//    等被瀏覽器正規化或把真名帶進網址列的情況。與入案 submitIntake 共用同一判定。
const OPAQUE_PATIENT_ID = /^[A-Za-z0-9_-]{1,128}$/;
export function isOpaquePatientId(id: unknown): id is string {
  return typeof id === 'string' && OPAQUE_PATIENT_ID.test(id);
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
