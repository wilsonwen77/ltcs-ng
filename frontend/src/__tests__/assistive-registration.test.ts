import { afterEach, describe, expect, it, vi } from 'vitest';
import { listAssistiveDevices, registerAssistiveDevice } from '../api/assistiveDeviceRegistration';
afterEach(() => vi.restoreAllMocks());

const EXT = {
  deviceType: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-type',
  applicationStatus: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-application-status',
  assetId: 'https://ltcs-ng.tw/fhir/StructureDefinition/assistive-device-asset-id',
};

describe('assistive registration api', () => {
  it('blocks unsafe patient id', async () => { const f = vi.spyOn(globalThis, 'fetch'); await expect(registerAssistiveDevice({ patientId: '../x', deviceType: 'walker', applicationStatus: 'requested' })).rejects.toThrow(); expect(f).not.toHaveBeenCalled(); });
  it('maps Basic readback id', async () => { vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ resource: { id: 'basic-1' } }), { status: 201 })); await expect(registerAssistiveDevice({ patientId: 'pat-1', deviceType: 'walker', applicationStatus: 'requested' })).resolves.toBe('basic-1'); });

  it('list blocks unsafe patient id', async () => { const f = vi.spyOn(globalThis, 'fetch'); await expect(listAssistiveDevices('../x')).rejects.toThrow(); expect(f).not.toHaveBeenCalled(); });

  it('list maps Basic entries to rows; drops non-Basic', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ entries: [
      { resourceType: 'Basic', id: 'adr-1', extension: [
        { url: EXT.deviceType, valueCode: 'wheelchair' },
        { url: EXT.applicationStatus, valueCode: 'approved' },
        { url: EXT.assetId, valueString: 'asset-9' },
      ] },
      { resourceType: 'Patient', id: 'pat-1' },
    ] }), { status: 200 }));
    const rows = await listAssistiveDevices('pat-1');
    expect(rows).toEqual([{ id: 'adr-1', deviceType: 'wheelchair', status: 'approved', assetId: 'asset-9' }]);
  });

  it('list rejects unknown deviceType/status to null (fail-safe render)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ entries: [
      { resourceType: 'Basic', id: 'adr-2', extension: [
        { url: EXT.deviceType, valueCode: 'jetpack' },
        { url: EXT.applicationStatus, valueCode: 'paid' },
      ] },
    ] }), { status: 200 }));
    const rows = await listAssistiveDevices('pat-1');
    expect(rows).toEqual([{ id: 'adr-2', deviceType: null, status: null, assetId: '' }]);
  });

  it('list throws on non-ok', async () => { vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 403 })); await expect(listAssistiveDevices('pat-1')).rejects.toThrow('403'); });
});
