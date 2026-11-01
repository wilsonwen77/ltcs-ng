import { API_BASE } from '../config';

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

/** 列本租戶機構。 */
export async function listOrganizations(): Promise<OrganizationResource[]> {
  const res = await fetch(`${API_BASE}/organizations`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  return Array.isArray(body.entries) ? (body.entries as OrganizationResource[]) : [];
}
