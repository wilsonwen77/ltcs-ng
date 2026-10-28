import { afterEach, describe, expect, it, vi } from 'vitest';
import { NHI_SYSTEM, type DrugBinding } from '../api/medication';
import { createAndVerifyMedicationRequest } from '../api/medicationRequest';

const PATIENT = 'pat-1';
const CODE = 'A100000001';
const binding: DrugBinding = { coding: [{ system: NHI_SYSTEM, code: CODE, display: '測試藥' }] };

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const patient = (id = PATIENT) => ({ resourceType: 'Patient', id });
const medRequest = (id: string) => ({
  resourceType: 'MedicationRequest', id, status: 'active', intent: 'order',
  subject: { reference: `Patient/${PATIENT}` },
  medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: CODE }] },
});

describe('createAndVerifyMedicationRequest（開藥 api）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('Patient 確認→POST（帶 Idempotency-Key＋careType）→讀回核對，成功回 id', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))                       // Patient GET
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: medRequest('mrq-1') }, 201)) // POST
      .mockResolvedValueOnce(jsonResponse(medRequest('mrq-1'), 200));            // readback GET
    vi.stubGlobal('fetch', fetchSpy);

    const result = await createAndVerifyMedicationRequest(PATIENT, binding, { careType: 'nursing-care', dosageText: '每日三次' });
    expect(result).toEqual({ id: 'mrq-1', patientId: PATIENT, nhiCode: CODE });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/fhir\/Patient\/pat-1$/);
    const post = fetchSpy.mock.calls[1];
    expect(post[0]).toMatch(/\/medication\/requests$/);
    expect(post[1].method).toBe('POST');
    expect(post[1].headers['Idempotency-Key']).toMatch(/^mrq-/);
    expect(JSON.parse(post[1].body)).toMatchObject({ patientId: PATIENT, nhiCode: CODE, careType: 'nursing-care', dosageText: '每日三次' });
    expect(fetchSpy.mock.calls[2][0]).toMatch(/\/fhir\/MedicationRequest\/mrq-1$/);
  });

  it('不送出：個案識別碼無效 → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationRequest('../evil', binding)).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('讀回病人不一致 → fail-closed 丟', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: medRequest('mrq-2') }, 201))
      .mockResolvedValueOnce(jsonResponse({ ...medRequest('mrq-2'), subject: { reference: 'Patient/pat-2' } }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationRequest(PATIENT, binding)).rejects.toThrow(/病人不一致/);
  });

  it('POST 非 2xx → 丟，不宣稱落地', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({}, 403));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationRequest(PATIENT, binding)).rejects.toThrow();
  });
});
