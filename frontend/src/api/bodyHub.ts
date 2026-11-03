// bodyHub 健康中樞 API：住民健康總覽（八大系統面板）。可接現有生理量測（vitalSign）補上可量測項，
//   其餘維度以示範值呈現（demo 標記）。mock-first fallback。
// 🔴 純顯示總覽：不送件、不申報、不寫入任何資源；僅唯讀讀取量測。
// 🔴 fail-closed：PROD(NO_FALLBACK) 後端失敗一律拋錯、不退示範；DEV 後端未起時退示範（lastSource=mock）。
// 🔴 去敏：patientId 須 opaque（isOpaquePatientId 守衛），非 opaque 一律拒。
import { FORCE_MOCK, NO_FALLBACK } from '../config';
import { isOpaquePatientId } from './fhir';
import { latestByType, listVitalSigns, trendByType, type VitalType } from './vitalSign';
import { BODY_HUB_MOCK } from '../data/bodyHubMock';

/** 單一指標。value/unit 為數值量測；textKey 為文字狀態（如「良好」）的 i18n 後綴（兩者擇一）。 */
export interface BodyMetric {
  /** i18n 標籤後綴（bodyHub.metrics.<key>）。 */
  key: string;
  value?: number;
  unit?: string;
  /** 文字狀態值的 i18n 後綴（bodyHub.states.<textKey>）。 */
  textKey?: string;
  /** 迷你趨勢線資料（時間升冪數列）。 */
  trend?: number[];
  /** true＝示範值（非實際量測）；由量測覆寫後改 false。 */
  demo: boolean;
  tone?: 'good' | 'neutral' | 'warn';
}

export interface BodySystem {
  /** 系統 id：brain/respiratory/cardiovascular/digestive/composition/muscle/skeletal/exercise。 */
  id: string;
  /** 面板強調色（對應人體錨點顏色）。 */
  color: string;
  /** 人體 SVG 錨點（百分比座標 0–100）。 */
  anchor: { x: number; y: number };
  metrics: BodyMetric[];
}

export interface BodyHubData {
  systems: BodySystem[];
}

/** 來源旗標：頁層據此顯示「示範資料（後端未連線）」標記。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

/** 可量測項覆寫對映：systemId.metricKey ← vitalSign 型別。其餘維度維持示範值。 */
const MEASURED: { system: string; metric: string; type: VitalType }[] = [
  { system: 'respiratory', metric: 'spo2', type: 'spo2' },
  { system: 'respiratory', metric: 'respRate', type: 'respiratory-rate' },
  { system: 'cardiovascular', metric: 'restingHr', type: 'pulse' },
  { system: 'composition', metric: 'weight', type: 'body-weight' },
];

/** 深拷貝示範資料，避免覆寫汙染共用常數。 */
function cloneMock(): BodyHubData {
  return {
    systems: BODY_HUB_MOCK.systems.map((s) => ({
      ...s,
      anchor: { ...s.anchor },
      metrics: s.metrics.map((m) => ({ ...m, trend: m.trend ? [...m.trend] : undefined })),
    })),
  };
}

/**
 * 以量測資料覆寫可量測項（純函式，供測試重用）。
 * 有量測→value 取最新、trend 取該型別序列、demo=false；無量測→維持示範值。
 */
export function overlayMeasured(
  base: BodyHubData,
  latest: Map<VitalType, { value: number; unit: string; t: number }>,
  trends: Map<VitalType, { value: number }[]>,
): BodyHubData {
  for (const map of MEASURED) {
    const l = latest.get(map.type);
    if (!l) continue;
    const system = base.systems.find((s) => s.id === map.system);
    const metric = system?.metrics.find((m) => m.key === map.metric);
    if (!metric) continue;
    metric.value = l.value;
    metric.demo = false;
    const series = trends.get(map.type);
    if (series && series.length >= 2) metric.trend = series.map((p) => p.value);
  }
  return base;
}

function mock(): BodyHubData {
  lastSource = 'mock';
  return cloneMock();
}

/**
 * 讀住民健康中樞總覽（依 opaque patientId）。
 * 🔴 非 opaque id 一律拋錯（fail-closed）。後端好了後可把 vitalSign 以外維度改接實資料。
 */
export async function fetchBodyHub(patientId: string): Promise<BodyHubData> {
  if (!isOpaquePatientId(patientId)) throw new Error('bodyHub: 個案識別碼無效');
  if (FORCE_MOCK) return mock();
  try {
    const rows = await listVitalSigns(patientId);
    lastSource = 'live';
    return overlayMeasured(cloneMock(), latestByType(rows), trendByType(rows));
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退示範
    console.warn('[bodyHub] 後端不可用，退示範總覽：', (err as Error).message);
    return mock();
  }
}
