import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CaseCaregiverSupportPage from '../pages/CaseCaregiverSupportPage';
import CaseAssistiveDeviceRegistrationPage from '../pages/CaseAssistiveDeviceRegistrationPage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderRoute(element: React.ReactElement) { return render(<MemoryRouter initialEntries={['/cases/pat-1']}><Routes><Route path="/cases/:id" element={element} /></Routes></MemoryRouter>); }

describe('第一波五模組個案前端入口', () => {
  it('照顧者支持頁顯示表單與空清單，空關係人送出會失敗', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ entries: [] }), { status: 200 }));
    renderRoute(<CaseCaregiverSupportPage />);
    expect(await screen.findByRole('heading', { name: '照顧者支持' })).toBeTruthy();
    expect(screen.getByText('尚無照顧者支持紀錄')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '記錄支持服務' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
  it('輔具登記頁能送出申請並回報成功', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ resource: { id: 'basic-1' } }), { status: 201 }));
    renderRoute(<CaseAssistiveDeviceRegistrationPage />);
    expect(await screen.findByRole('heading', { name: '輔具登記' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '送出輔具登記' }));
    expect((await screen.findByRole('status')).textContent).toContain('輔具登記已送出');
  });
});
