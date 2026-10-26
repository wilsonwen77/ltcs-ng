// 照顧計畫檢視：讀通用 /fhir CarePlan/Goal/Task/CareTeam，組成顯示模型。
// 🔴 去敏：patientId opaque 守衛＋encodeURIComponent＋非 opaque 零查詢；人員一律以 roster 英碼 alias 顯示（不渲染真名）。
// 🔴 fail-closed：PROD(NO_FALLBACK) 失敗拋錯、不退 mock；DEV 後端未起時 mock。
// (A) submit 對齊延後（等後端 careplan 原子交易端點）＝台帳殘留。
import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { isOpaquePatientId } from './fhir';
import { CARE_TEAM_ROSTER } from '../data/careTeamRoster';
import { CARE_PLAN_VIEW_MOCK } from '../data/carePlanViewMock';

export interface CarePlanViewGoal {
  text: string;
}
export interface CarePlanViewTask {
  text: string;
  assigneeAlias: string; // roster 英碼（非真名）；未知→—
}
export interface CarePlanViewTeamMember {
  alias: string;
  roleLabel: string;
}
export interface CarePlanView {
  plan: { title: string; status: string } | null;
  goals: CarePlanViewGoal[];
  tasks: CarePlanViewTask[];
  team: CarePlanViewTeamMember[];
}

export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

const ROSTER_BY_ID = new Map(CARE_TEAM_ROSTER.map((m) => [m.id, m]));
const DASH = '—';

/** 嚴格解析 `Practitioner/<id>` 參照 → id；非此格式（含裸 id）→ null。 */
function practitionerId(ref: string | undefined): string | null {
  const m = /^Practitioner\/(.+)$/.exec(ref ?? '');
  return m ? m[1] : null;
}
/** Practitioner/<id> 參照 → roster 英碼 alias（去敏；非嚴格格式/未知→—，不渲染真名）。 */
function refToAlias(ref: string | undefined): string {
  const id = practitionerId(ref);
  return id ? (ROSTER_BY_ID.get(id)?.alias ?? DASH) : DASH;
}

type Res = Record<string, unknown>;

/** 由 FHIR 資源陣列組顯示模型（依 resourceType 分桶）。 */
export function toCarePlanView(resources: Res[]): CarePlanView {
  let plan: CarePlanView['plan'] = null;
  const goals: CarePlanViewGoal[] = [];
  const tasks: CarePlanViewTask[] = [];
  const team: CarePlanViewTeamMember[] = [];
  for (const r of resources) {
    switch (r.resourceType) {
      case 'CarePlan': {
        // 取第一筆（查詢已 _sort；單一個案單一現行計畫）。
        if (!plan) plan = { title: String(r.title ?? ''), status: String(r.status ?? '') };
        break;
      }
      case 'Goal': {
        const text = (r.description as { text?: string } | undefined)?.text;
        if (text) goals.push({ text });
        break;
      }
      case 'Task': {
        const text = (r.description as string | undefined) ?? '';
        const owner = (r.owner as { reference?: string } | undefined)?.reference;
        if (text) tasks.push({ text, assigneeAlias: refToAlias(owner) });
        break;
      }
      case 'CareTeam': {
        const parts = (r.participant as { member?: { reference?: string } }[] | undefined) ?? [];
        for (const p of parts) {
          const id = practitionerId(p.member?.reference); // 嚴格 Practitioner/<id>
          const m = id ? ROSTER_BY_ID.get(id) : undefined;
          if (m) team.push({ alias: m.alias, roleLabel: m.roleLabel });
          // 非嚴格格式/名單外 → 不顯示（去敏：不渲染未知人員/真名）
        }
        break;
      }
      default:
        break;
    }
  }
  return { plan, goals, tasks, team };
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

function entriesOf(bundle: unknown): Res[] {
  const entries = (bundle as { entry?: { resource?: Res }[] })?.entry ?? [];
  return entries.map((e) => e.resource).filter((r): r is Res => !!r);
}

function mockView(): CarePlanView {
  lastSource = 'mock';
  return toCarePlanView(CARE_PLAN_VIEW_MOCK);
}

export async function fetchCarePlanView(patientId: string): Promise<CarePlanView> {
  if (!isOpaquePatientId(patientId)) throw new Error('careplan-view: non-opaque patient id rejected');
  if (FORCE_MOCK) return mockView();
  try {
    const q = encodeURIComponent(patientId);
    const [cp, goal, task, team] = await Promise.all([
      fhirFetch(`/fhir/CarePlan?subject=Patient/${q}&_sort=-date`),
      fhirFetch(`/fhir/Goal?subject=Patient/${q}`),
      fhirFetch(`/fhir/Task?patient=Patient/${q}`),
      fhirFetch(`/fhir/CareTeam?subject=Patient/${q}`),
    ]);
    lastSource = 'live';
    return toCarePlanView([...entriesOf(cp), ...entriesOf(goal), ...entriesOf(task), ...entriesOf(team)]);
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed
    console.warn('[carePlanView] 後端不可用，fallback 到 mock：', (err as Error).message);
    return mockView();
  }
}
