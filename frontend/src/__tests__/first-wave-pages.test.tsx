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
  it('輔具登記頁顯示空清單，送出申請回報成功', async () => {
    // 掛載先 GET /active 列清單、送出走 POST：每次回新 Response（body 僅能讀一次）。
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : (input as Request).url ?? String(input);
      return Promise.resolve(
        url.includes('/active')
          ? new Response(JSON.stringify({ patientId: 'pat-1', total: 0, entries: [] }), { status: 200 })
          : new Response(JSON.stringify({ resource: { id: 'basic-1' } }), { status: 201 }),
      );
    });
    renderRoute(<CaseAssistiveDeviceRegistrationPage />);
    expect(await screen.findByRole('heading', { name: '輔具登記' })).toBeTruthy();
    expect(await screen.findByText('尚無登記資料。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '送出輔具登記' }));
    expect((await screen.findByRole('status')).textContent).toContain('輔具登記已送出');
  });
});
