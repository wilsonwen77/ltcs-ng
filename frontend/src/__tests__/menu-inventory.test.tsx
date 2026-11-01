import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import MenuPage from '../pages/MenuPage';
import InventoryPage from '../pages/InventoryPage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function emptyFetch() {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ entries: [] }), { status: 200 }));
}

describe('第一波菜單／倉儲前端閉環', () => {
  it('菜單頁載入機構清單並擋空白菜色', async () => {
    emptyFetch();
    render(<MemoryRouter><MenuPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '菜單排程' })).toBeTruthy();
    await screen.findByText('目前無菜單。');
    fireEvent.click(screen.getByRole('button', { name: '新增菜單' }));
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('倉儲頁載入清單並擋負數庫存', async () => {
    emptyFetch();
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: '倉儲庫存' })).toBeTruthy();
    await screen.findByText('目前無庫存品項。');
    const quantity = screen.getByRole('spinbutton') as HTMLInputElement;
    fireEvent.change(quantity, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: '新增品項' }));
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
