import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OrgRolePage from '../pages/OrgRolePage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('機構與人員角色頁', () => {
  it('停用人員在角色指派選單標示並禁用', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ entries: [{ resourceType: 'Organization', id: 'org-1', name: '示範機構' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ entries: [
        { resourceType: 'Practitioner', id: 'p-active', active: true, name: [{ text: '在職人員' }] },
        { resourceType: 'Practitioner', id: 'p-inactive', active: false, name: [{ text: '離職人員' }] },
      ] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ entries: [] }), { status: 200 }));

    render(<OrgRolePage />);
    expect(await screen.findByRole('heading', { name: '機構與人員角色' })).toBeTruthy();
    const inactive = screen.getByRole('option', { name: '離職人員（已停用）' }) as HTMLOptionElement;
    expect(inactive.disabled).toBe(true);
  });
});
