import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRole,
  listRoles,
  practitionerIdOf,
  roleCategoryOf,
  supervisorRoleIdOf,
} from '../api/practitionerRole';

const CATEGORY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';
const SUPERVISOR_EXTENSION_URL = 'https://fhir.ltcs-ng.tw/StructureDefinition/ltcs-supervisor';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const role = (id: string, pid: string, cat = 'care-service', supId?: string) => ({
  resourceType: 'PractitionerRole', id,
  practitioner: { reference: `Practitioner/${pid}` },
  organization: { reference: 'Organization/o-1' },
  code: [{ coding: [{ system: CATEGORY_SYSTEM, code: cat }] }],
  ...(supId ? { extension: [{ url: SUPERVISOR_EXTENSION_URL, valueReference: { reference: `PractitionerRole/${supId}` } }] } : {}),
});

describe('practitionerRole api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createRole：POST 帶 Idempotency-Key(prole-)＋人員/機構/類別，回傳落地', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: role('r-1', 'p-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createRole({ practitionerId: 'p-1', organizationId: 'o-1', category: 'care-service' });
    expect(r.resourceType).toBe('PractitionerRole');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/practitioner-roles$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^prole-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ practitionerId: 'p-1', organizationId: 'o-1', category: 'care-service' });
  });

  it('createRole：supervisorRoleId 帶入 body', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: role('r-2', 'p-2', 'care-service', 'r-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    await createRole({ practitionerId: 'p-2', organizationId: 'o-1', category: 'care-service', supervisorRoleId: 'r-1' });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ supervisorRoleId: 'r-1' });
  });

  it('createRole：後端 400（不得督導自己）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ code: 'LTCS-PR-400-SELF-SUPERVISION' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createRole({ practitionerId: 'p-1', organizationId: 'o-1', category: 'care-service', supervisorRoleId: 'r-x' })).rejects.toThrow();
  });

  it('listRoles：supervisorRoleId 過濾帶入 query（督導看團隊）', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [role('r-2', 'p-2', 'care-service', 'r-1')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listRoles({ supervisorRoleId: 'r-1' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/practitioner-roles\?supervisorRoleId=r-1$/);
    expect(rows).toHaveLength(1);
    expect(supervisorRoleIdOf(rows[0])).toBe('r-1');
  });

  it('helpers：取人員 id／類別／督導角色 id', async () => {
    const r = role('r-9', 'p-9', 'home-service-supervisor', 'r-1');
    expect(practitionerIdOf(r)).toBe('p-9');
    expect(roleCategoryOf(r)).toBe('home-service-supervisor');
    expect(supervisorRoleIdOf(r)).toBe('r-1');
    expect(supervisorRoleIdOf(role('r-10', 'p-10'))).toBe('');
  });
});
