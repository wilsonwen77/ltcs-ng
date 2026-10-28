import { API_BASE } from '../config';
import { PERSONNEL_CATEGORIES, type PersonnelCategory } from './personnel';

const CATEGORY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';
const SUPERVISOR_EXTENSION_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-supervisor';

export interface PractitionerRoleInput {
  practitionerId: string;
  organizationId: string;
  category: PersonnelCategory;
  supervisorRoleId?: string;
  active?: boolean;
}

export interface PractitionerRoleResource {
  resourceType?: unknown;
  id?: unknown;
  active?: unknown;
  practitioner?: { reference?: unknown };
  organization?: { reference?: unknown };
  code?: Array<{ coding?: Array<{ system?: unknown; code?: unknown }> }>;
  extension?: Array<{ url?: unknown; valueReference?: { reference?: unknown } }>;
}

export interface RoleListFilter {
  practitionerId?: string;
  organizationId?: string;
  supervisorRoleId?: string;
}

function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `prole-${c.randomUUID()}`;
  return `prole-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function responseJson(res: Response, action: string): Promise<unknown> {
  if (!res.ok) throw new Error(`practitioner-role: ${action} ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`practitioner-role: ${action} 回應無效`);
  }
}

/** 取角色的長照類別碼。 */
export function roleCategoryOf(r: PractitionerRoleResource): PersonnelCategory | null {
  for (const c of r.code ?? []) {
    for (const coding of c.coding ?? []) {
      if (coding.system === CATEGORY_SYSTEM && typeof coding.code === 'string'
        && (PERSONNEL_CATEGORIES as readonly string[]).includes(coding.code)) {
        return coding.code as PersonnelCategory;
      }
    }
  }
  return null;
}

/** 取角色所綁人員 id（去前綴 Practitioner/）。 */
export function practitionerIdOf(r: PractitionerRoleResource): string {
  const ref = r.practitioner?.reference;
  return typeof ref === 'string' && ref.startsWith('Practitioner/') ? ref.slice('Practitioner/'.length) : '';
}

/** 取督導角色 id（去前綴 PractitionerRole/）；無督導回空字串。 */
export function supervisorRoleIdOf(r: PractitionerRoleResource): string {
  for (const e of r.extension ?? []) {
    if (e.url === SUPERVISOR_EXTENSION_URL && typeof e.valueReference?.reference === 'string') {
      const ref = e.valueReference.reference;
      return ref.startsWith('PractitionerRole/') ? ref.slice('PractitionerRole/'.length) : '';
    }
  }
  return '';
}

/** 指派人員角色（綁人員×機構×角色，選填督導）。後端驗相依皆本租戶既有、不得督導自己。失敗一律丟。 */
export async function createRole(input: PractitionerRoleInput): Promise<PractitionerRoleResource> {
  const res = await fetch(`${API_BASE}/practitioner-roles`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify({
      practitionerId: input.practitionerId,
      organizationId: input.organizationId,
      category: input.category,
      ...(input.supervisorRoleId ? { supervisorRoleId: input.supervisorRoleId } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    }),
  });
  const result = await responseJson(res, 'POST');
  if (!result || typeof result !== 'object' || !('resource' in result)) throw new Error('practitioner-role: POST 回應無效');
  const resource = (result as { resource: PractitionerRoleResource }).resource;
  if (resource?.resourceType !== 'PractitionerRole' || typeof resource.id !== 'string') {
    throw new Error('practitioner-role: 回應非 PractitionerRole');
  }
  return resource;
}

/** 列本租戶人員角色（可選依人員／機構／督導過濾；督導過濾＝看團隊）。 */
export async function listRoles(filter: RoleListFilter = {}): Promise<PractitionerRoleResource[]> {
  const params = new URLSearchParams();
  if (filter.practitionerId) params.set('practitionerId', filter.practitionerId);
  if (filter.organizationId) params.set('organizationId', filter.organizationId);
  if (filter.supervisorRoleId) params.set('supervisorRoleId', filter.supervisorRoleId);
  const q = params.toString();
  const res = await fetch(`${API_BASE}/practitioner-roles${q ? `?${q}` : ''}`, {
    method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
  });
  const body = (await responseJson(res, 'GET')) as { entries?: unknown };
  return Array.isArray(body.entries) ? (body.entries as PractitionerRoleResource[]) : [];
}
