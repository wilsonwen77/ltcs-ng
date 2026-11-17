import { describe, expect, it } from '@jest/globals';
import { FakeFhirStore, TENANT_A, TENANT_SYSTEM } from './fixtures';

describe('FakeFhirStore patient query filter', () => {
  it('patient／subject 參數只回指定個案，避免測試替身假綠', async () => {
    const store = new FakeFhirStore(false, [
      { resourceType: 'Observation', id: 'obs-a', subject: { reference: 'Patient/pat-A1' }, meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
      { resourceType: 'Observation', id: 'obs-b', subject: { reference: 'Patient/pat-A2' }, meta: { security: [{ system: TENANT_SYSTEM, code: TENANT_A }] } },
    ]);
    const byPatient = await store.search(TENANT_A, 'Observation', { patient: 'pat-A1' });
    expect(byPatient.entry?.map((e) => e.resource?.id)).toEqual(['obs-a']);
    const bySubject = await store.search(TENANT_A, 'Observation', { subject: 'Patient/pat-A2' });
    expect(bySubject.entry?.map((e) => e.resource?.id)).toEqual(['obs-b']);
  });
});
