import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NHI_SYSTEM, type DrugBinding } from '../api/medication';
import MedicationOrderPanel from '../components/medication/MedicationOrderPanel';

const PATIENT = 'pat-1';
const CODE = 'A100000001';
const binding: DrugBinding = { coding: [{ system: NHI_SYSTEM, code: CODE, display: '測試藥' }] };

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const medRequest = (id: string) => ({
  resourceType: 'MedicationRequest', id, status: 'active', intent: 'order',
  subject: { reference: `Patient/${PATIENT}` },
  medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: CODE }] },
});

describe('MedicationOrderPanel（開立用藥護理動作）', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('點「開立」→送出開藥並讀回核對→顯示成功，且回呼落地 id', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ resourceType: 'Patient', id: PATIENT }, 200)) // Patient GET
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: medRequest('mrq-9') }, 201)) // POST
      .mockResolvedValueOnce(jsonResponse(medRequest('mrq-9'), 200)); // readback
    vi.stubGlobal('fetch', fetchSpy);
    const onOrdered = vi.fn();

    render(<MedicationOrderPanel patientId={PATIENT} binding={binding} onOrdered={onOrdered} />);
    const submit = screen.getByRole('button');
    fireEvent.click(submit);

    await waitFor(() => expect(onOrdered).toHaveBeenCalledWith('mrq-9'));
    expect(fetchSpy.mock.calls[1][0]).toMatch(/\/medication\/requests$/);
    expect(fetchSpy.mock.calls[1][1].headers['Idempotency-Key']).toMatch(/^mrq-/);
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body).careType).toBe('nursing-care');
  });

  it('送出失敗→顯示錯誤、不回呼', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ resourceType: 'Patient', id: PATIENT }, 200))
      .mockResolvedValueOnce(jsonResponse({}, 403));
    vi.stubGlobal('fetch', fetchSpy);
    const onOrdered = vi.fn();

    render(<MedicationOrderPanel patientId={PATIENT} binding={binding} onOrdered={onOrdered} />);
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(onOrdered).not.toHaveBeenCalled();
  });
});
