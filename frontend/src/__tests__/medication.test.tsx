import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { NHI_SYSTEM, searchDrugs, toBinding, type DrugCandidate } from '../api/medication';
import QuickSelect from '../components/medication/QuickSelect';

vi.mock('../state/AppState', () => ({
  useApp: () => ({
    session: { tenant: 'tenant-A', expiresAt: Math.floor(Date.now() / 1000) + 3600 },
    loading: false,
    role: 'supervisor',
    subsystem: 'homecare',
    setSubsystem: vi.fn(),
    logout: vi.fn(),
  }),
}));

const candidate: DrugCandidate = {
  source: 'live',
  nhiCode: 'A100000001', nameZh: '有效測試藥', nameEn: 'Active test medicine',
  form: '錠劑', dose: '5', doseUnit: 'mg', manufacturer: 'manufacturer',
  atcCode: 'A01AA01', atcLabel: '', highAlert: null, controlled: false,
};

function response(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('medication live API contract', () => {
  it('empty query does not call the backend', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(searchDrugs('   ')).resolves.toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps only a valid backend candidate and marks it live', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{ ...candidate, source: undefined }])));
    await expect(searchDrugs('有效')).resolves.toEqual([candidate]);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/medication/search?'), expect.objectContaining({ credentials: 'include' }));
  });

  it('accepts unknown high-alert status but rejects an invalid value', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ ...candidate, source: undefined, highAlert: null }])));
    await expect(searchDrugs('有效')).resolves.toEqual([candidate]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ ...candidate, source: undefined, highAlert: 'unknown' }])));
    await expect(searchDrugs('有效')).rejects.toThrow(/回應格式/);
  });

  it('fails closed on HTTP or malformed response and never returns mock', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({}, false, 503)));
    await expect(searchDrugs('有效')).rejects.toThrow(/503/);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response([{ nhiCode: 'fake' }])));
    await expect(searchDrugs('有效')).rejects.toThrow(/回應格式/);
  });

  it('builds FHIR coding only from a live candidate and the frozen canonical', () => {
    expect(toBinding(candidate).coding[0]).toEqual({ system: NHI_SYSTEM, code: candidate.nhiCode, display: candidate.nameZh });
    expect(() => toBinding({ ...candidate, source: 'mock' })).toThrow(/mock|正式資料來源/);
  });
});

describe('QuickSelect live states', () => {
  it('shows loading then live results and allows keyboard selection', async () => {
    let resolveFetch!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const onSelect = vi.fn();
    render(<QuickSelect onSelect={onSelect} debounceMs={0} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '有效' } });
    expect(await screen.findByText('搜尋中…')).toBeTruthy();
    resolveFetch(response([{ ...candidate, source: undefined }]));
    await screen.findByRole('listbox');
    expect(screen.getByText('高警訊未評估')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ coding: expect.any(Array) }), candidate);
  });

  it('shows an honest error and no candidate when the backend fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({}, false, 503)));
    render(<QuickSelect onSelect={vi.fn()} debounceMs={0} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    expect((await screen.findByRole('alert')).textContent).toContain('藥品主檔查詢失敗');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('cannot select a stale result while the next query is still debouncing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{ ...candidate, source: undefined }])));
    const onSelect = vi.fn();
    render(<QuickSelect onSelect={onSelect} debounceMs={50} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '有效' } });
    await screen.findByRole('listbox');
    fireEvent.change(input, { target: { value: '另一種藥' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('registered medication route', () => {
  it('is reachable through the authenticated App router', async () => {
    render(<MemoryRouter initialEntries={['/medication']}><App /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: '藥品主檔' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '藥品' })).toBeTruthy();
  });
});
