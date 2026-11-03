import { API_BASE, FORCE_MOCK, NO_FALLBACK } from '../config';
import { ORGANIZATION_MOCK } from '../data/organizationMock';

export const FACILITY_SERVICE_TYPES = ['home', 'community', 'residential'] as const;
export type FacilityServiceType = (typeof FACILITY_SERVICE_TYPES)[number];
export type FacilityServiceTypeDisplay = FacilityServiceType | 'comprehensive';
export const FACILITY_SERVICE_TYPE_EXTENSION = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type';

export interface OrganizationInput {
  name: string;
  partOfId?: string;
  serviceTypes?: FacilityServiceType[];
}

export interface OrganizationResource {
  resourceType?: unknown;
  id?: unknown;
  name?: unknown;
  partOf?: { reference?: unknown };
  extension?: Array<{ url?: unknown; valueCode?: unknown }>;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `org-${c.randomUUID()}`;
  return `org-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`organization: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`organization: ${action} 回應無效`);
  }
}

/** 機構顯示名（非個資，照原樣）。 */
export function orgName(o: OrganizationResource): string {
  return typeof o.name === 'string' ? o.name : '';
}

/** 讀取機構受控服務類型 extension；未知 URL/值一律忽略。 */
export function facilityServiceTypesOf(o: OrganizationResource): FacilityServiceTypeDisplay[] {
  const values = (o.extension ?? [])
    .filter((ext) => ext.url === FACILITY_SERVICE_TYPE_EXTENSION)
    .map((ext) => ext.valueCode)
    .filter((value): value is FacilityServiceTypeDisplay =>
      typeof value === 'string' && [...FACILITY_SERVICE_TYPES, 'comprehensive'].includes(value as FacilityServiceTypeDisplay),
    );
  return [...new Set(values)];
}

/** 建立機構資料（經後端去敏＋讀回核對）。回傳落地資源。失敗一律丟。 */
export async function createOrganization(input: OrganizationInput): Promise<OrganizationResource> {
  const res = await fetch(`${API_BASE}/organizations`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      name: input.name,
      ...(input.partOfId ? { partOfId: input.partOfId } : {}),
      ...(input.serviceTypes?.length ? { serviceTypes: input.serviceTypes } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('organization: POST 回應無效');
  const resource = (result as { resource: OrganizationResource }).resource;
  if (resource?.resourceType !== 'Organization' || typeof resource.id !== 'string') {
    throw new Error('organization: 回應非 Organization');
  }
  return resource;
}

/** 來源旗標：頁層據此顯示「示範資料（後端未連線）」標記。 */
export let lastSource: 'live' | 'mock' = FORCE_MOCK ? 'mock' : 'live';

function mockOrganizations(): OrganizationResource[] {
  lastSource = 'mock';
  return ORGANIZATION_MOCK as OrganizationResource[];
}

/**
 * 列本租戶機構（含服務類型軸 extension）。
 * 🔴 fail-closed：PROD(NO_FALLBACK) 失敗一律拋錯、不退 mock；DEV 後端未起時退示範機構（lastSource=mock），
 * 讓服務類型軸（居家/社區/住宿/綜合）仍可呈現。
 */
export async function listOrganizations(): Promise<OrganizationResource[]> {
  if (FORCE_MOCK) return mockOrganizations();
  try {
    const res = await fetch(`${API_BASE}/organizations`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    });
    const body = (await responseJson(res, 'GET')) as { entries?: unknown };
    lastSource = 'live';
    return Array.isArray(body.entries) ? (body.entries as OrganizationResource[]) : [];
  } catch (err) {
    if (NO_FALLBACK) throw err; // 🔴 PROD fail-closed
    console.warn('[organization] 後端不可用，fallback 到示範機構：', (err as Error).message);
    return mockOrganizations();
  }
}
