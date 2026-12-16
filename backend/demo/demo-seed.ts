/**
 * 🔵 DEMO-ONLY 種子資料（純假資料，絕無真實住民個資）。
 *
 * 用途：讓本機 demo 一開畫面就有住民/人員可點，核心流程（開案→評估→照護計畫→排班→
 * 床邊服務→交班、計價試算、規範查詢、儀表板）能實際操作並看到資料。
 *
 * 🔴 紅線：此檔只在 demo（`demo/main-demo.ts`，記憶體 FakeFhirStore）使用，
 *   正式 src 不引用、不入正式啟動路徑。所有姓名/身分皆虛構。
 *
 * 形狀對齊：
 *   - 每筆資源 meta.security 標租戶（tenant-A / tenant-B），通過 BFF 出口逐物件授權（C-01）。
 *   - Patient 以 extension 承載子系統/床號/CMS 等（對齊 frontend `patientToDomain` 的 EXT 讀取）。
 *   - Observation 以 subject 綁住民，供個案健康/儀表板讀取。
 */
import { loadConfig } from '../src/config/configuration';
import type { FhirResource } from '../src/tenant/tenant-authz.service';

const TENANT_SYSTEM = loadConfig({}).tenant.securitySystem;
/** 前端 `src/api/fhir.ts` 讀取住民 extension 的 base url（需一致才顯示床號/CMS 等）。 */
const EXT = 'https://ltcs-ng.example/fhir/StructureDefinition';

function tenantMeta(tenant: string) {
  return { security: [{ system: TENANT_SYSTEM, code: tenant }], versionId: '1' };
}

type ExtMap = Record<string, string | null | undefined>;

function patient(opts: {
  id: string;
  tenant: string;
  name: string;
  gender: 'male' | 'female';
  birthDate: string;
  active?: boolean;
  ext: ExtMap;
}): FhirResource {
  const extension = Object.entries(opts.ext)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => ({ url: `${EXT}/${k}`, valueString: String(v) }));
  return {
    resourceType: 'Patient',
    id: opts.id,
    meta: tenantMeta(opts.tenant),
    active: opts.active ?? true,
    name: [{ text: opts.name, family: opts.name.slice(0, 1) }],
    gender: opts.gender,
    birthDate: opts.birthDate,
    extension,
  } as unknown as FhirResource;
}

function observation(opts: {
  id: string;
  tenant: string;
  patientId: string;
  code: string;
  system?: string;
  display: string;
  value: string;
  effective: string;
}): FhirResource {
  return {
    resourceType: 'Observation',
    id: opts.id,
    meta: tenantMeta(opts.tenant),
    status: 'final',
    subject: { reference: `Patient/${opts.patientId}` },
    effectiveDateTime: opts.effective,
    code: { coding: [{ system: opts.system ?? 'http://loinc.org', code: opts.code, display: opts.display }], text: opts.display },
    valueString: opts.value,
  } as unknown as FhirResource;
}

function practitioner(opts: { id: string; tenant: string; name: string; category: string }): FhirResource {
  return {
    resourceType: 'Practitioner',
    id: opts.id,
    meta: tenantMeta(opts.tenant),
    active: true,
    name: [{ text: opts.name, family: opts.name.slice(0, 1) }],
    extension: [
      { url: `${EXT}/personnelCategory`, valueString: opts.category },
    ],
  } as unknown as FhirResource;
}

/** 🔵 DEMO 住民（全為虛構姓名）。tenant-A 三位 + tenant-B 一位（供跨租戶隔離示範）。 */
const PATIENTS: FhirResource[] = [
  patient({
    id: 'pat-A1', tenant: 'tenant-A', name: '陳美玲', gender: 'female', birthDate: '1952-03-12',
    ext: { subsystem: 'homecare', cmsLevel: '第4級', agencyType: '居家服務', disabilityDegree: '極重度',
      livingStatus: '固定與他人同住', language: '國語,台語', welfare: '一般戶', primaryContactRelation: '女兒' },
  }),
  patient({
    id: 'pat-A2', tenant: 'tenant-A', name: '林志強', gender: 'male', birthDate: '1948-07-05',
    ext: { subsystem: 'daycare', cmsLevel: '第6級', agencyType: '日間照顧', disabilityDegree: '重度',
      livingStatus: '與配偶同住', language: '國語', welfare: '中低收入戶', primaryContactRelation: '配偶' },
  }),
  patient({
    id: 'pat-A3', tenant: 'tenant-A', name: '王秀英', gender: 'female', birthDate: '1939-11-23',
    ext: { subsystem: 'residential', bed: 'A-203', cmsLevel: '第7級', agencyType: '住宿式長照',
      disabilityDegree: '極重度', livingStatus: '住宿機構', language: '台語', welfare: '低收入戶', primaryContactRelation: '兒子' },
  }),
  patient({
    id: 'pat-B1', tenant: 'tenant-B', name: '黃大同', gender: 'male', birthDate: '1955-01-30',
    ext: { subsystem: 'homecare', cmsLevel: '第3級', agencyType: '居家服務', disabilityDegree: '中度',
      livingStatus: '獨居', language: '國語', welfare: '一般戶', primaryContactRelation: '姪女' },
  }),
];

/** 🔵 DEMO 觀測值（綁 tenant-A 的住民，供健康/儀表板有資料）。 */
const OBSERVATIONS: FhirResource[] = [
  observation({ id: 'obs-demo-bp1', tenant: 'tenant-A', patientId: 'pat-A1', code: '85354-9', display: '血壓', value: '128/78 mmHg', effective: '2026-12-10T09:00:00+08:00' }),
  observation({ id: 'obs-demo-temp1', tenant: 'tenant-A', patientId: 'pat-A1', code: '8310-5', display: '體溫', value: '36.4 °C', effective: '2026-12-10T09:05:00+08:00' }),
  observation({ id: 'obs-demo-cms1', tenant: 'tenant-A', patientId: 'pat-A1', code: 'cms-level', system: 'https://ltcs-ng.tw/fhir/CodeSystem/cms', display: 'CMS 失能等級', value: '第4級', effective: '2026-11-20T10:00:00+08:00' }),
  observation({ id: 'obs-demo-barthel1', tenant: 'tenant-A', patientId: 'pat-A1', code: 'barthel', system: 'https://ltcs-ng.tw/fhir/CodeSystem/assessment', display: '巴氏量表 (Barthel ADL)', value: '25 分', effective: '2026-11-20T10:10:00+08:00' }),
  observation({ id: 'obs-demo-bp2', tenant: 'tenant-A', patientId: 'pat-A2', code: '85354-9', display: '血壓', value: '134/82 mmHg', effective: '2026-12-11T08:30:00+08:00' }),
];

/** 🔵 DEMO 人員（虛構）。 */
const PRACTITIONERS: FhirResource[] = [
  practitioner({ id: 'prac-A1', tenant: 'tenant-A', name: '張淑芬', category: 'care-service' }),
  practitioner({ id: 'prac-A2', tenant: 'tenant-A', name: '李建宏', category: 'professional-service' }),
];

export const DEMO_SEED: FhirResource[] = [...PATIENTS, ...OBSERVATIONS, ...PRACTITIONERS];
