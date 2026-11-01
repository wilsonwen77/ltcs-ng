import { afterEach, describe, expect, it, vi } from 'vitest';
import { FACILITY_SERVICE_TYPES, createOrganization, facilityServiceTypesOf, listOrganizations, orgName } from '../api/organization';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const org = (id: string, name = '示範機構') => ({ resourceType: 'Organization', id, name });

describe('organization api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createOrganization：POST 帶 Idempotency-Key(org-)＋name，回傳落地', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: org('o-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createOrganization({ name: '示範機構' });
    expect(r.resourceType).toBe('Organization');
    expect(orgName(r)).toBe('示範機構');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/organizations$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^org-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ name: '示範機構' });
  });

  it('createOrganization：partOfId 帶入 body', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: org('o-2') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    await createOrganization({ name: '附設日照', partOfId: 'o-1' });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ name: '附設日照', partOfId: 'o-1' });
  });

  it('createOrganization：服務類型帶入 body', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: org('o-3') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    await createOrganization({ name: '綜合機構', serviceTypes: ['home', 'community'] });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({
      name: '綜合機構',
      serviceTypes: ['home', 'community'],
    });
  });

  it('createOrganization：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createOrganization({ name: '' })).rejects.toThrow();
  });

  it('listOrganizations：回 entries', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries: [org('o-1'), org('o-2', '第二機構')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listOrganizations();
    expect(rows).toHaveLength(2);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/organizations$/);
    expect(orgName(rows[1])).toBe('第二機構');
  });

  it('facilityServiceTypesOf：只讀受控 extension，忽略未知 URL 並保留綜合標記', () => {
    expect(FACILITY_SERVICE_TYPES).toEqual(['home', 'community', 'residential']);
    expect(facilityServiceTypesOf({
      extension: [
        { url: 'https://other.example/ext', valueCode: 'home' },
        { url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type', valueCode: 'home' },
        { url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type', valueCode: 'comprehensive' },
        { url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-facility-service-type', valueCode: 'unknown' },
      ],
    })).toEqual(['home', 'comprehensive']);
  });
});
