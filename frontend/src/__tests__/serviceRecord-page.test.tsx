import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CaseServiceRecordPage from '../pages/CaseServiceRecordPage';

const jsonResponse = (body: unknown, status = 200): Response => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
} as unknown as Response);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('CaseServiceRecordPage 流程導覽', () => {
  it('床邊紀錄成功後提供交班下一步，沿用 opaque patient id', async () => {
    const procedure = { resourceType: 'Procedure', id: 'pr-9', status: 'completed' };
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ total: 0, entries: [] }))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: procedure }, 201))
      .mockResolvedValueOnce(jsonResponse({ total: 1, entries: [procedure] }));
    vi.stubGlobal('fetch', fetchSpy);
    render(
      <MemoryRouter initialEntries={['/cases/pat-1/service-records']}>
        <Routes>
          <Route path="/cases/:id/service-records" element={<CaseServiceRecordPage />} />
          <Route path="/cases/:id/handovers" element={<div data-testid="handovers">handovers</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText('尚無服務紀錄');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '記一筆' })); });
    expect(await screen.findByRole('status')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '繼續交班' }));
    expect(screen.getByTestId('handovers')).toBeTruthy();
  });
});
