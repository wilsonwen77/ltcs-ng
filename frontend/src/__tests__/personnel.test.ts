import { afterEach, describe, expect, it, vi } from 'vitest';
import { categoryOf, createPersonnel, lifecycleOf, listPersonnel, PERSONNEL_CATEGORIES } from '../api/personnel';

const CATEGORY_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-personnel-category';
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const practitioner = (id: string, cat = 'care-service') => ({
  resourceType: 'Practitioner', id, name: [{ text: '員工' }],
  qualification: [{ code: { coding: [{ system: CATEGORY_SYSTEM, code: cat }] } }],
});

describe('personnel api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createPersonnel：POST 帶 Idempotency-Key＋category，回傳落地 Practitioner', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: practitioner('pr-1') }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createPersonnel({ name: '王小明', category: 'care-service', licenseNo: 'CS-1' });
    expect(r.resourceType).toBe('Practitioner');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/personnel$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^pers-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ name: '王小明', category: 'care-service', licenseNo: 'CS-1' });
  });

  it('createPersonnel：後端 400（白名單外類別）→ 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'invalid category' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createPersonnel({ name: 'x', category: 'care-service' })).rejects.toThrow();
  });

  it('listPersonnel：類別過濾帶 query；回 entries', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [practitioner('pr-2', 'professional-service')] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listPersonnel('professional-service');
    expect(rows).toHaveLength(1);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/personnel\?category=professional-service$/);
    expect(categoryOf(rows[0])).toBe('professional-service');
  });

  it('categoryOf：非受控 system 的 coding 不誤認', () => {
    expect(categoryOf({ qualification: [{ code: { coding: [{ system: 'https://other', code: 'care-service' }] } }] })).toBeNull();
  });

  it('v2.4：前端類別同步六類，生命週期解析不信任未知 extension', () => {
    expect(PERSONNEL_CATEGORIES).toEqual([
      'care-service', 'home-service-supervisor', 'professional-service',
      'care-management', 'community-integrated-case-management', 'announced-other',
    ]);
    expect(lifecycleOf({ active: false, extension: [
      { url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event', valueCode: 'departure' },
      { url: 'https://fhir.ltcs-ng.tw/StructureDefinition/ltc-lifecycle-event-date', valueDate: '2026-10-20' },
      { url: 'https://other', valueString: 'death' },
    ] })).toEqual({ active: false, event: 'departure', eventDate: '2026-10-20' });
    expect(lifecycleOf({ active: true, extension: [{ url: 'https://other', valueCode: 'death' }] })).toEqual({
      active: true, event: null, eventDate: null,
    });
  });
});
