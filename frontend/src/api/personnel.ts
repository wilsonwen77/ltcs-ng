import { API_BASE } from '../config';

/** v2.4 長照人員六類（與後端 LTC_PERSONNEL_CATEGORIES 一致）；第6類維持動態公告語義。 */
export const PERSONNEL_CATEGORIES = [
  'care-service',
  'home-service-supervisor',
  'professional-service',
  'care-management',
  'community-integrated-case-management',
  'announced-other',
] as const;
export type PersonnelCategory = (typeof PERSONNEL_CATEGORIES)[number];

export interface PersonnelInput {
  name: string;
  category: PersonnelCategory;
  licenseNo?: string;
}

export interface PractitionerResource {
  resourceType?: unknown;
  id?: unknown;
  active?: unknown;
  name?: Array<{ text?: unknown }>;
  qualification?: Array<{ code?: { coding?: Array<{ system?: unknown; code?: unknown }> }; identifier?: Array<{ value?: unknown }> }>;
  extension?: Array<{ url?: unknown; valueCode?: unknown; valueDate?: unknown }>;
}

const CATEGORY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `pers-${c.randomUUID()}`;
  return `pers-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`personnel: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`personnel: ${action} 回應無效`);
  }
}

/** 取 Practitioner 的長照人員類別碼（抓 qualification 上受控 category coding）。 */
export function categoryOf(p: PractitionerResource): PersonnelCategory | null {
  for (const q of p.qualification ?? []) {
    for (const c of q.code?.coding ?? []) {
      if (c.system === CATEGORY_SYSTEM && typeof c.code === 'string' && (PERSONNEL_CATEGORIES as readonly string[]).includes(c.code)) {
        return c.code as PersonnelCategory;
      }
    }
  }
  return null;
}

export type PersonnelLifecycle = {
  active: boolean;
  event: 'departure' | 'death' | null;
  eventDate: string | null;
};

const LIFECYCLE_EVENT_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event';
const LIFECYCLE_EVENT_DATE_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event-date';

/** 只解析後端受控 lifecycle extensions；未知碼或日期不渲染成狀態。 */
export function lifecycleOf(p: PractitionerResource): PersonnelLifecycle {
  const event = p.extension?.find((x) => x.url === LIFECYCLE_EVENT_URL)?.valueCode;
  const eventDate = p.extension?.find((x) => x.url === LIFECYCLE_EVENT_DATE_URL)?.valueDate;
  const knownEvent = event === 'departure' || event === 'death' ? event : null;
  const knownDate = typeof eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(eventDate) ? eventDate : null;
  return { active: p.active !== false, event: knownEvent, eventDate: knownDate };
}

/** 建立機構人員（經後端六類硬擋＋去敏＋讀回核對）。回傳落地資源。失敗一律丟。 */
export async function createPersonnel(input: PersonnelInput): Promise<PractitionerResource> {
  const res = await fetch(`${API_BASE}/personnel`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({ name: input.name, category: input.category, ...(input.licenseNo ? { licenseNo: input.licenseNo } : {}) }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('personnel: POST 回應無效');
  const resource = (result as { resource: PractitionerResource }).resource;
  if (resource?.resourceType !== 'Practitioner') throw new Error('personnel: 回應非 Practitioner');
  return resource;
}

/** 列本租戶人員（可選類別過濾）。 */
export async function listPersonnel(category?: PersonnelCategory): Promise<PractitionerResource[]> {
  const q = category ? `?category=${encodeURIComponent(category)}` : '';
  const res = await fetch(`${API_BASE}/personnel${q}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  return Array.isArray(body.entries) ? (body.entries as PractitionerResource[]) : [];
}
