// 個案資料服務：設定化 API base。
// 真實後端走 FHIR Patient / Observation（經 BFF）。
// 🔴 Gate#11 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；
// 僅 DEV 在後端未起時自動用本機 mock（lastSource=mock），供前端單獨可跑。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import type { PatientCase, Subsystem } from '../types';
import { bundleEntries, patientToDomain, isOpaquePatientId } from './fhir';
import mockCases from '../mock/cases.json';

const MOCK: PatientCase[] = mockCases as PatientCase[];

/** 資料來源旗標，供 UI 顯示「目前為示範資料」橫幅。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

// 🔴 storage:A（Wilson 拍板）：改吃 backend httpOnly session cookie。
// 前端不再持有/傳 token；credentials:'include' 讓瀏覽器自動帶 cookie，
// 後端 SmartAuthGuard 由 cookie 驗證（GET 非寫入、無 CSRF 閘）。
async function fhirFetch(path: string): Promise<unknown> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/fhir+json' },
  });
  if (!res.ok) throw new Error(`FHIR ${res.status} ${res.statusText}`);
  return res.json();
}

function mockList(subsystem?: Subsystem): PatientCase[] {
  lastSource = 'mock';
  return subsystem ? MOCK.filter((c) => c.subsystem === subsystem) : MOCK;
}

export async function listCases(subsystem: Subsystem | undefined): Promise<PatientCase[]> {
  if (FORCE_MOCK) return mockList(subsystem);
  try {
    const q = subsystem ? `?subsystem=${subsystem}` : '';
    const bundle = await fhirFetch(`/fhir/Patient${q}`);
    lastSource = 'live';
    const patients = bundleEntries(bundle, 'Patient') as Parameters<typeof patientToDomain>[0][];
    return patients.map((p) => patientToDomain(p));
  } catch (err) {
    if (NO_FALLBACK) throw err;
    console.warn('[cases] 後端不可用，fallback 到 mock：', (err as Error).message);
    return mockList(subsystem);
  }
}

export async function getCase(id: string): Promise<PatientCase | undefined> {
  // 🔴 去敏縱深（整合 task 2）：個案 id 進 FHIR URL 前必過 opaque 語法守衛（與 health/assessment/careplan 讀路徑一致）；
  //    非 opaque 一律拒（fail-closed），不以真名/路徑字元查詢。頁層雖已擋，api 層再守一道防繞過。
  if (!isOpaquePatientId(id)) throw new Error('getCase: non-opaque patient id rejected');
  if (FORCE_MOCK) {
    lastSource = 'mock';
    return MOCK.find((c) => c.id === id);
  }
  try {
    const q = encodeURIComponent(id);
    const [patient, obsBundle] = await Promise.all([
      fhirFetch(`/fhir/Patient/${q}`),
      fhirFetch(`/fhir/Observation?subject=Patient/${q}&_sort=-date`),
    ]);
    lastSource = 'live';
    const observations = bundleEntries(obsBundle, 'Observation') as Parameters<
      typeof patientToDomain
    >[1];
    return patientToDomain(patient as Parameters<typeof patientToDomain>[0], observations);
  } catch (err) {
    if (NO_FALLBACK) throw err;
    console.warn('[cases] 後端不可用，fallback 到 mock：', (err as Error).message);
    lastSource = 'mock';
    return MOCK.find((c) => c.id === id);
  }
}
