import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});
