// 評估結果讀取：讀通用 /fhir/Observation（code=barthel/cms），Barthel→趨勢序列、CMS→等級歷史。
// 🔴 fail-closed：PROD(NO_FALLBACK) 失敗拋錯、不退 mock；DEV 後端未起時 mock。
// 🔴 去敏：patientId opaque 守衛＋encodeURIComponent＋非 opaque 零查詢；臨床值/碼為資料不翻。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { isOpaquePatientId } from './fhir';
import { toSeries, type DiagnosticObservation, type TrendSeries } from './healthReport';
import { ASSESSMENT_SYSTEM, BARTHEL_CODE, CMS_CODE, cmsLevelDisplay } from '../data/assessmentCodes';
import { ASSESSMENT_RESULTS_MOCK } from '../data/assessmentResultsMock';

/** CMS 等級歷史單筆（code＝CMSLevel 碼、display＝鏡像顯示、effective＝時間）。 */
export interface CmsEntry {
  code: string;
  display: string;
  effective: string;
}
/** 評估結果：Barthel 趨勢序列（可 null）＋ CMS 等級歷史（時間升冪）。 */
export interface AssessmentResults {
  barthel: TrendSeries | null;
  cms: CmsEntry[];
}

export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

type ObsResource = Record<string, unknown>;

/** 由 FHIR Observation 陣列萃取 Barthel 趨勢＋CMS 等級歷史。 */
export function toResults(obs: ObsResource[]): AssessmentResults {
  const barthelObs: DiagnosticObservation[] = [];
  const cms: CmsEntry[] = [];
  for (const r of obs) {
    if (r.resourceType !== 'Observation') continue;
    const codeStr = (r.code as { coding?: { system?: string; code?: string }[] } | undefined)?.coding?.find(
      (c) => c.system === ASSESSMENT_SYSTEM,
    )?.code;
    const eff = (r.effectiveDateTime as string | undefined) ?? '';
    if (!eff) continue;
    if (codeStr === BARTHEL_CODE) {
      const vq = r.valueQuantity as { value?: number; unit?: string } | undefined;
      if (vq && typeof vq.value === 'number') {
        barthelObs.push({
          code: { code: BARTHEL_CODE, display: '巴氏量表' },
          effective: eff,
          valueQuantity: { value: vq.value, unit: vq.unit ?? 'score' },
        });
      }
    } else if (codeStr === CMS_CODE) {
      // 🔴 fail-closed：搜「所有」coding，只接受 10 個已知 CMSLevel 碼；未知碼不收（不原樣顯示假成功）。
      const codings = (r.valueCodeableConcept as { coding?: { system?: string; code?: string }[] } | undefined)?.coding ?? [];
      let matched: { code: string; display: string } | null = null;
      for (const c of codings) {
        const d = c.code ? cmsLevelDisplay(c.code) : null;
        if (d) { matched = { code: c.code as string, display: d }; break; }
      }
      if (matched) cms.push({ code: matched.code, display: matched.display, effective: eff });
    }
  }
  const barthelSeries = barthelObs.length ? toSeries(barthelObs)[0] : null;
  cms.sort((a, b) => Date.parse(a.effective) - Date.parse(b.effective) || a.effective.localeCompare(b.effective));
  return { barthel: barthelSeries ?? null, cms };
}

async function fhirFetch(path: string): Promise<unknown> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/fhir+json' },
  });
  if (!res.ok) throw new Error(`FHIR ${res.status} ${res.statusText}`);
  return res.json();
}

function mockResults(): AssessmentResults {
  lastSource = 'mock';
  return toResults(ASSESSMENT_RESULTS_MOCK);
}

export async function fetchAssessmentResults(patientId: string): Promise<AssessmentResults> {
  if (!isOpaquePatientId(patientId)) throw new Error('assessment-results: non-opaque patient id rejected');
  if (FORCE_MOCK) return mockResults();
  try {
    const q = encodeURIComponent(patientId);
    const bundle = await fhirFetch(`/fhir/Observation?subject=Patient/${q}&_sort=date&_count=200`);
    lastSource = 'live';
    const entries = (bundle as { entry?: { resource?: ObsResource }[] })?.entry ?? [];
    return toResults(entries.map((e) => e.resource).filter((r): r is ObsResource => !!r));
  } catch (err) {
    if (NO_FALLBACK) throw err;
    console.warn('[assessmentResults] 後端不可用，fallback 到 mock：', (err as Error).message);
    return mockResults();
  }
}
