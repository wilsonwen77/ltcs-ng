import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PharmacistWorkbenchPage from '../pages/PharmacistWorkbenchPage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('藥師工作台', () => {
  it('預設便利模式並可切換 VPN 密集模式', () => {
    render(<MemoryRouter><PharmacistWorkbenchPage /></MemoryRouter>);
    expect(screen.getByTestId('pharmacist-workbench').getAttribute('data-mode')).toBe('convenience');
    fireEvent.click(screen.getByRole('button', { name: 'VPN 密集模式' }));
    expect(screen.getByTestId('pharmacist-workbench').getAttribute('data-mode')).toBe('vpn');
  });

  it('提供手機相機入口，CSV 只預覽不觸發 FHIR', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<MemoryRouter><PharmacistWorkbenchPage /></MemoryRouter>);
    const imageInput = screen.getByLabelText('拍照或選取紙本文件') as HTMLInputElement;
    expect(imageInput.accept).toContain('image/*');
    expect(imageInput.getAttribute('capture')).toBe('environment');
    const csvInput = screen.getByLabelText('匯入 CSV') as HTMLInputElement;
    fireEvent.change(csvInput, { target: { files: [new File(['patientId,documentType,drugCode,status,recordedAt\npat-1,藥袋,,pending,2026-11-01'], 'records.csv', { type: 'text/csv' })] } });
    expect(await screen.findByText('CSV 預覽')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('人工確認 CSV 藥碼後才寫入並驗證 MedicationStatement readback', async () => {
    const medication = { resourceType: 'MedicationStatement', id: 'ms-1', status: 'active', subject: { reference: 'Patient/pat-1' }, medicationCodeableConcept: { coding: [{ system: 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode', code: 'NHI-001' }] } };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/medication/NHI-001')) return new Response(JSON.stringify({ source: 'live', nhiCode: 'NHI-001', nameZh: '測試藥', nameEn: 'Test', form: '錠', dose: '1', doseUnit: '錠', manufacturer: '廠商', atcCode: '', atcLabel: '', highAlert: null, controlled: false, ingredient: '', licenseNo: '', indication: '', dosage: '', monographPdfUrl: null, cartonPdfUrl: null, appearanceImageUrl: null }), { status: 200 });
      if (url.endsWith('/fhir/Patient/pat-1')) return new Response(JSON.stringify({ resourceType: 'Patient', id: 'pat-1' }), { status: 200 });
      if (url.endsWith('/medication/statements')) return new Response(JSON.stringify({ resource: medication }), { status: 201 });
      if (url.endsWith('/fhir/MedicationStatement/ms-1')) return new Response(JSON.stringify(medication), { status: 200 });
      throw new Error(`unexpected fetch ${url} ${(init as RequestInit | undefined)?.method ?? 'GET'}`);
    });
    render(<MemoryRouter><PharmacistWorkbenchPage /></MemoryRouter>);
    const csvInput = screen.getByLabelText('匯入 CSV') as HTMLInputElement;
    fireEvent.change(csvInput, { target: { files: [new File(['patientId,documentType,drugCode,status,recordedAt\npat-1,藥袋,NHI-001,pending,2026-11-01'], 'records.csv', { type: 'text/csv' })] } });
    const confirm = await screen.findByRole('button', { name: '人工確認並寫入' });
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByText('已確認並完成 readback')).toBeTruthy());
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});
