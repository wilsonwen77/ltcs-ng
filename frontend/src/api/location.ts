import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { LOCATION_BOARD_MOCK } from '../data/locationBoardMock';

const LOCATION_EVENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-location-event';
const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';
const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';

export const RESIDENT_EVENTS = ['fall-suspected', 'immobility-suspected', 'sos', 'geofence-exit'] as const;
export const STAFF_EVENTS = ['dispatch-available', 'dispatch-assigned', 'off-site'] as const;
export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export type LocationEvent = (typeof RESIDENT_EVENTS)[number] | (typeof STAFF_EVENTS)[number];
export type Severity = (typeof SEVERITIES)[number];
export type SubjectKind = 'patient' | 'practitioner';

export interface LocationAlertRow {
  id: string;
  event: LocationEvent;
  severity: Severity;
  subjectKind: SubjectKind;
  subjectId: string;
  floor: string;
  zone: string;
  effectiveDateTime: string;
  note: string;
}

interface FlagResource {
  resourceType?: unknown;
  id?: unknown;
  status?: unknown;
  subject?: { reference?: unknown };
  period?: { start?: unknown };
  code?: { coding?: Array<{ system?: unknown; code?: unknown }> };
  extension?: Array<{ url?: unknown; valueString?: unknown }>;
  note?: Array<{ text?: unknown }>;
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

/** 來源旗標：頁層據此顯示「示範資料（後端未連線）」標記。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

/** FHIR Flag 陣列 → 看板列（過濾非定位碼/非 active、依嚴重度與時間排序）。 */
function toBoard(entries: unknown[]): LocationAlertRow[] {
  const rows: LocationAlertRow[] = [];
  for (const entry of entries) {
    const row = toRow(entry as FlagResource);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => {
    const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (s !== 0) return s;
    return b.effectiveDateTime.localeCompare(a.effectiveDateTime);
  });
  return rows;
}

function mockBoard(): LocationAlertRow[] {
  lastSource = 'mock';
  return toBoard(LOCATION_BOARD_MOCK);
}

/**
 * 機構層定位告警看板：全租戶 active 定位 Flag（住民＋人員調度）。僅機構員工可用。
 * 🔴 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；DEV 後端未起時退示範事件（lastSource=mock）。
 */
export async function listLocationBoard(): Promise<LocationAlertRow[]> {
  if (FORCE_MOCK) return mockBoard();
  try {
    const res = await fetch(`${API_BASE}/location-events/board`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`location: board ${res.status}`);
    let body: { entries?: unknown };
    try {
      body = (await res.json()) as { entries?: unknown };
    } catch {
      throw new Error('location: board 回應無效');
    }
    lastSource = 'live';
    return toBoard(Array.isArray(body.entries) ? body.entries : []);
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed：不靜默退 mock
    console.warn('[location] 後端不可用，fallback 到示範事件：', (err as Error).message);
    return mockBoard();
  }
}

function eventOf(r: FlagResource): LocationEvent | null {
  for (const c of r.code?.coding ?? []) {
    if (c.system === LOCATION_EVENT_SYSTEM && typeof c.code === 'string') {
      const code = c.code;
      if ((RESIDENT_EVENTS as readonly string[]).includes(code) || (STAFF_EVENTS as readonly string[]).includes(code)) {
        return code as LocationEvent;
      }
    }
  }
  return null;
}

function extString(r: FlagResource, url: string): string {
  for (const e of r.extension ?? []) {
    if (e.url === url && typeof e.valueString === 'string') return e.valueString;
  }
  return '';
}

function toRow(r: FlagResource): LocationAlertRow | null {
  if (r?.resourceType !== 'Flag' || typeof r.id !== 'string' || r.status !== 'active') return null;
  const event = eventOf(r);
  if (!event) return null;
  const ref = typeof r.subject?.reference === 'string' ? r.subject.reference : '';
  let subjectKind: SubjectKind | null = null;
  let subjectId = '';
  if (ref.startsWith('Patient/')) { subjectKind = 'patient'; subjectId = ref.slice('Patient/'.length); }
  else if (ref.startsWith('Practitioner/')) { subjectKind = 'practitioner'; subjectId = ref.slice('Practitioner/'.length); }
  if (!subjectKind) return null;

  const sevRaw = extString(r, FLAG_SEVERITY_EXT);
  const severity: Severity = (SEVERITIES as readonly string[]).includes(sevRaw) ? (sevRaw as Severity) : 'warning';

  let floor = '';
  let zone = '';
  const dataRaw = extString(r, FLAG_DATA_EXT);
  if (dataRaw) {
    try {
      const d = JSON.parse(dataRaw) as { floor?: unknown; zone?: unknown };
      if (typeof d.floor === 'string') floor = d.floor;
      if (typeof d.zone === 'string') zone = d.zone;
    } catch {
      /* 脈絡資料損毀時忽略，不影響告警顯示 */
    }
  }

  return {
    id: r.id,
    event,
    severity,
    subjectKind,
    subjectId,
    floor,
    zone,
    effectiveDateTime: typeof r.period?.start === 'string' ? r.period.start : '',
    note: typeof r.note?.[0]?.text === 'string' ? (r.note[0].text as string) : '',
  };
}
