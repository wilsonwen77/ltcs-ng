import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCaregiverSupport, listCaregiverSupports } from '../api/caregiverSupport';

afterEach(() => vi.restoreAllMocks());
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('caregiver support api', () => {
  it('rejects non-opaque patient ids before network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(listCaregiverSupports('../patient')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('posts related person support and maps readback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ resource: { resourceType: 'Observation', id: 'obs-1', effectiveDateTime: '2026-11-02T01:00:00Z', valueCodeableConcept: { coding: [{ system: 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-caregiver-support', code: 'respite-support' }] }, note: [{ text: '夜間支持' }] } }, 201));
    const row = await createCaregiverSupport({ patientId: 'pat-1', relatedPersonId: 'rp-1', supportType: 'respite-support', note: '夜間支持' });
    expect(row).toMatchObject({ id: 'obs-1', supportType: 'respite-support', note: '夜間支持' });
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toMatchObject({ patientId: 'pat-1', relatedPersonId: 'rp-1', supportType: 'respite-support' });
  });
});
