// 健康報告趨勢服務：讀 FHIR LtcsDiagnosticObservation（經 BFF），分組成跨期趨勢序列。
// 🔴 Gate#11 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；DEV 後端未起時用本機 mock（lastSource=mock）。
// 🔴 去敏：本層只處理臨床量測（value/unit/LOINC）；患者身分以 isOpaquePatientId 守衛＋encodeURIComponent，
//   非 opaque 一律拒（fail-closed），不以真名/路徑字元查詢 URL。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { isOpaquePatientId } from './fhir';
import { HEALTH_REPORT_MOCK } from '../data/healthReportMock';

/** FHIR Quantity（value[x]=Quantity；system 鎖 UCUM）。 */
export interface Quantity {
  value: number;
  unit: string;
  system?: string; // UCUM: http://unitsofmeasure.org
  code?: string; // UCUM code
}
export interface ReferenceRange {
  low?: Quantity;
  high?: Quantity;
}
/** 對齊 LtcsDiagnosticObservation（趨勢）：code(1..1)/effective/valueQuantity(UCUM)/referenceRange。 */
export interface DiagnosticObservation {
  status?: string;
  code: { code: string; display: string; system?: string };
  effective: string; // 正規化後的 ISO 時間（來源 effective[x] 四型擇一）
  valueQuantity: Quantity;
  referenceRange?: ReferenceRange;
}

/** 單一趨勢點。inRange：null＝無參考範圍、無法判定。 */
export interface TrendPoint {
  effective: string;
  value: number;
  inRange: boolean | null;
}
/** 依「檢項×單位」分組的跨期趨勢序列。points 以時間升冪排序。key 唯一（code|unit）。 */
export interface TrendSeries {
  key: string; // `${code}|${unit}` 唯一鍵（同 LOINC 不同單位視為不同序列，避免跨單位誤比）
  code: string;
  display: string;
  unit: string;
  low: number | null;
  high: number | null;
  points: TrendPoint[];
}

export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

/** 時間→毫秒（供真時間升冪排序；非跨時區安全的字串比較）。無法解析回 NaN。 */
function toMillis(iso: string): number {
  return Date.parse(iso);
}

/**
 * 將扁平 Observation 依「code×unit」分組、依時間升冪排序、計算在/超範圍 → 趨勢序列。
 * 🔴 同一 LOINC 但不同 UCUM 單位分成不同序列（避免 5 mmol/L 與 70–99 mg/dL 跨單位誤比）。
 */
export function toSeries(obs: DiagnosticObservation[]): TrendSeries[] {
  const byKey = new Map<string, DiagnosticObservation[]>();
  for (const o of obs) {
    const k = `${o.code.code}|${o.valueQuantity.unit}`;
    const arr = byKey.get(k) ?? [];
    arr.push(o);
    byKey.set(k, arr);
  }
  const series: TrendSeries[] = [];
  for (const [key, list] of byKey) {
    const sorted = [...list].sort((a, b) => {
      const da = toMillis(a.effective);
      const db = toMillis(b.effective);
      if (Number.isNaN(da) || Number.isNaN(db)) return a.effective.localeCompare(b.effective);
      return da - db;
    });
    const first = sorted[0];
    // 序列層 low/high 僅供「範圍帶顯示」用，取最後一筆具範圍者為代表。
    const ranged = [...sorted].reverse().find((o) => o.referenceRange?.low || o.referenceRange?.high);
    const low = ranged?.referenceRange?.low?.value ?? null;
    const high = ranged?.referenceRange?.high?.value ?? null;
    series.push({
      key,
      code: first.code.code,
      display: first.code.display,
      unit: first.valueQuantity.unit,
      low,
      high,
      // 🔴 inRange 以「該筆自身的參考範圍」判定，歷史點不套到最新範圍（避免臨床誤判）。
      points: sorted.map((o) => {
        const pl = o.referenceRange?.low?.value ?? null;
        const ph = o.referenceRange?.high?.value ?? null;
        return {
          effective: o.effective,
          value: o.valueQuantity.value,
          inRange: inRange(o.valueQuantity.value, pl, ph),
        };
      }),
    });
  }
  // 以檢項 display 穩定排序，UI 呈現一致。
  return series.sort((a, b) => a.display.localeCompare(b.display) || a.unit.localeCompare(b.unit));
}

function inRange(v: number, low: number | null, high: number | null): boolean | null {
  if (low === null && high === null) return null;
  if (low !== null && v < low) return false;
  if (high !== null && v > high) return false;
  return true;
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

function mockSeries(): TrendSeries[] {
  lastSource = 'mock';
  return toSeries(HEALTH_REPORT_MOCK);
}

/**
 * 讀某個案的健康報告趨勢（依 opaque patientId）。
 * 🔴 非 opaque id 一律拋錯（fail-closed）＋查詢前 encodeURIComponent，防真名/路徑字元進 URL。
 * backend 好了後只需在 try 內把 bundle 映射成 DiagnosticObservation[] 再 toSeries。
 */
export async function fetchHealthReport(patientId: string): Promise<TrendSeries[]> {
  if (!isOpaquePatientId(patientId)) throw new Error('health report: non-opaque patient id rejected');
  if (FORCE_MOCK) return mockSeries();
  try {
    const q = encodeURIComponent(patientId);
    const bundle = await fhirFetch(`/fhir/Observation?subject=Patient/${q}&category=diagnostic&_sort=date`);
    lastSource = 'live';
    return toSeries(fromBundle(bundle));
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退 mock
    console.warn('[healthReport] 後端不可用，fallback 到 mock：', (err as Error).message);
    return mockSeries();
  }
}

/** 取 Observation 的 effective[x] 四型擇一正規化為 ISO 字串（dateTime|instant|Period.start|Timing.event[0]）。 */
function readEffective(r: Record<string, unknown>): string | null {
  const dt = r.effectiveDateTime as string | undefined;
  if (dt) return dt;
  const inst = r.effectiveInstant as string | undefined;
  if (inst) return inst;
  const period = r.effectivePeriod as { start?: string } | undefined;
  if (period?.start) return period.start;
  const timing = r.effectiveTiming as { event?: string[] } | undefined;
  if (timing?.event?.[0]) return timing.event[0];
  return null;
}

/** FHIR Bundle → DiagnosticObservation[]（容錯：缺 valueQuantity/code/effective 的條目跳過）。 */
function fromBundle(bundle: unknown): DiagnosticObservation[] {
  const entries = (bundle as { entry?: { resource?: Record<string, unknown> }[] })?.entry ?? [];
  const out: DiagnosticObservation[] = [];
  for (const e of entries) {
    const r = e.resource;
    if (!r || r.resourceType !== 'Observation') continue;
    const vq = r.valueQuantity as Quantity | undefined;
    const coding = (r.code as { coding?: { code?: string; display?: string; system?: string }[] } | undefined)?.coding?.[0];
    const eff = readEffective(r);
    if (!vq || typeof vq.value !== 'number' || !vq.unit || !coding?.code || !eff) continue;
    const rr = r.referenceRange as { low?: Quantity; high?: Quantity }[] | undefined;
    out.push({
      status: r.status as string | undefined,
      code: { code: coding.code, display: coding.display ?? coding.code, system: coding.system },
      effective: eff,
      valueQuantity: vq,
      referenceRange: rr?.[0] ? { low: rr[0].low, high: rr[0].high } : undefined,
    });
  }
  return out;
}
