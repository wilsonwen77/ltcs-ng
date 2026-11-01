import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrugBinding, DrugCandidate } from '../api/medication';
import { NHI_SYSTEM } from '../api/medication';
import { createAndVerifyMedicationStatement, listActiveMedicationNhiCodes } from '../api/medicationStatement';
import CaseMedicationPage from '../pages/CaseMedicationPage';
import { devScopeForRole } from '../pages/LoginPage';

const binding: DrugBinding = {
  coding: [{ system: NHI_SYSTEM, code: 'A100000001', display: '有效測試藥' }],
  doseUnit: 'mg',
};

const candidate: DrugCandidate = {
  source: 'live',
  nhiCode: 'A100000001',
  nameZh: '有效測試藥',
  nameEn: 'Active test medicine',
  form: '錠劑',
  dose: '5',
  doseUnit: 'mg',
  manufacturer: 'manufacturer',
  atcCode: '',
  atcLabel: '',
  highAlert: null,
  controlled: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function statement(overrides: Record<string, unknown> = {}) {
  return {
    resourceType: 'MedicationStatement',
    id: 'ms-100',
    status: 'active',
    subject: { reference: 'Patient/pat-1' },
    medicationCodeableConcept: { coding: binding.coding },
    ...overrides,
  };
}

function patient(id = 'pat-1') {
  return { resourceType: 'Patient', id };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MedicationStatement POST then GET verification', () => {
  it('adds only create to the existing DEV read/search scope for caregiver roles', () => {
    expect(devScopeForRole('caregiver')).toBe('user/*.rs user/MedicationStatement.c');
    expect(devScopeForRole('supervisor')).toBe('user/*.rs user/MedicationStatement.c');
    expect(devScopeForRole('family')).toBe('user/*.rs');
    expect(devScopeForRole('system')).toBe('user/*.rs');
    expect(devScopeForRole('caregiver')).not.toMatch(/MedicationStatement\.[ud]/);
  });

  it('creates the project profile then reads the server id and verifies patient/code', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse(statement(), 200));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(createAndVerifyMedicationStatement('pat-1', binding)).resolves.toMatchObject({ id: 'ms-100' });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/fhir\/Patient\/pat-1$/);
    const post = fetchSpy.mock.calls[1];
    expect(post[0]).toMatch(/\/medication\/statements$/);
    expect(post[1]?.headers).toMatchObject({ 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(post[1]?.headers?.['Idempotency-Key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(String(post[1]?.body))).toEqual({ patientId: 'pat-1', nhiCode: 'A100000001' });
    expect(fetchSpy.mock.calls[2][0]).toMatch(/\/fhir\/MedicationStatement\/ms-100$/);
  });

  it('reuses the same UUID v4 Idempotency-Key when the same attempt is retried', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient('pat-retry'), 200))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse(patient('pat-retry'), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement({ subject: { reference: 'Patient/pat-retry' } }) }, 201))
      .mockResolvedValueOnce(jsonResponse(statement({ subject: { reference: 'Patient/pat-retry' } }), 200));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(createAndVerifyMedicationStatement('pat-retry', binding)).rejects.toThrow(/503/);
    await expect(createAndVerifyMedicationStatement('pat-retry', binding)).resolves.toMatchObject({ id: 'ms-100' });

    const firstKey = fetchSpy.mock.calls[1][1]?.headers?.['Idempotency-Key'];
    const secondKey = fetchSpy.mock.calls[3][1]?.headers?.['Idempotency-Key'];
    expect(firstKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(secondKey).toBe(firstKey);
    expect(String(secondKey)).not.toContain('pat-retry');
    expect(String(secondKey)).not.toContain('A100000001');
  });

  it('starts a new successful medication event with a new UUID key', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement(), }, 201))
      .mockResolvedValueOnce(jsonResponse(statement(), 200))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement({ id: 'ms-101' }) }, 201))
      .mockResolvedValueOnce(jsonResponse(statement({ id: 'ms-101' }), 200));
    vi.stubGlobal('fetch', fetchSpy);

    await createAndVerifyMedicationStatement('pat-1', binding);
    await createAndVerifyMedicationStatement('pat-1', binding);

    const firstKey = fetchSpy.mock.calls[1][1]?.headers?.['Idempotency-Key'];
    const secondKey = fetchSpy.mock.calls[4][1]?.headers?.['Idempotency-Key'];
    expect(firstKey).not.toBe(secondKey);
  });

  it('treats a server-side conditional replay as success only after the same GET verification', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: false, resource: statement() }, 200))
      .mockResolvedValueOnce(jsonResponse(statement(), 200));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationStatement('pat-1', binding)).resolves.toEqual({
      id: 'ms-100', patientId: 'pat-1', nhiCode: 'A100000001',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('rejects a non-opaque patient before any request', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationStatement('王大明', binding)).rejects.toThrow(/個案識別碼/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['missing id', statement({ id: undefined })],
    ['unsafe path id', statement({ id: '..' })],
    ['wrong patient', statement({ subject: { reference: 'Patient/pat-2' } })],
    ['wrong code', statement({ medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: 'OTHER' }] } })],
  ])('fails closed when POST response has %s', async (_label, created) => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: created }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationStatement('pat-1', binding)).rejects.toThrow(/未確認|不一致|無效/);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not POST when the patient cannot be read back in the current tenant', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse(patient('pat-2'), 200));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createAndVerifyMedicationStatement('pat-1', binding)).rejects.toThrow(/Patient|個案/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('does not report success when GET fails or returns a different resource', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse({}, 503)));
    await expect(createAndVerifyMedicationStatement('pat-1', binding)).rejects.toThrow(/未確認|503/);

    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse(statement({ id: 'ms-200' }), 200)));
    await expect(createAndVerifyMedicationStatement('pat-1', binding)).rejects.toThrow(/不一致/);
  });

  it('does not report success when the final GET is no longer active', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse(statement({ status: 'entered-in-error' }), 200)));

    await expect(createAndVerifyMedicationStatement('pat-1', binding)).rejects.toThrow(/狀態不是 active/);
  });
});

/**
 * 透明攔截 GET /medication/statements/active（CaseMedicationPage mount 的「在用優先」查詢）：
 * 回傳給定 entries（預設空），其餘請求委派當前已 stub 的 fetchSpy。
 * 效果：既有測試的序列與 fetchSpy 呼叫數「不含」active 查詢，原斷言完全保留。
 */
function interceptActive(activeEntries: unknown[] = []) {
  const delegate = globalThis.fetch as typeof fetch;
  vi.stubGlobal('fetch', vi.fn((input: unknown, init?: unknown) => {
    if (String(input).includes('/medication/statements/active')) {
      return Promise.resolve(jsonResponse({ patientId: 'pat-1', total: activeEntries.length, entries: activeEntries }));
    }
    return (delegate as unknown as (i: unknown, n?: unknown) => Promise<Response>)(input, init);
  }));
}

function renderPage(path: string, activeEntries: unknown[] = []) {
  interceptActive(activeEntries);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cases/:id/medication" element={<CaseMedicationPage />} />
        <Route path="/cases" element={<div data-testid="case-list">case list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function SwitchableMedicationRoute() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/cases/pat-2/medication')}>switch patient</button>
      <Routes><Route path="/cases/:id/medication" element={<CaseMedicationPage />} /></Routes>
    </>
  );
}

describe('case MedicationStatement page', () => {
  it('redirects a non-opaque route id without a request', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/王大明/medication');
    expect(screen.getByTestId('case-list')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows success only after search, POST and matching GET all succeed', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse(statement(), 200));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));

    expect((await screen.findByRole('status')).textContent).toContain('已確認寫入');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('keeps an honest unconfirmed state when readback fails', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse({}, 503));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));

    expect((await screen.findByRole('alert')).textContent).toContain('未確認落地');
    expect(screen.queryByRole('status')).toBeNull();
    const retry = screen.getByRole('button', { name: '加入個案用藥' });
    expect((retry as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(retry);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('releases the UI lock when Patient preflight fails before any POST', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse({}, 503));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));

    expect((await screen.findByRole('alert')).textContent).toContain('尚未送出');
    expect((screen.getByRole('button', { name: '加入個案用藥' }) as HTMLButtonElement).disabled).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps every attempted patient/code locked across an A to B to A sequence', async () => {
    const candidateB = { ...candidate, nhiCode: 'B200000002', nameZh: '第二測試藥' };
    const statementB = statement({
      medicationCodeableConcept: {
        coding: [{ system: NHI_SYSTEM, code: candidateB.nhiCode, display: candidateB.nameZh }],
      },
    });
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse([{ ...candidateB, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statementB }, 201))
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: '第一' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));
    await screen.findByRole('alert');

    fireEvent.change(input, { target: { value: '第二' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    const secondButton = screen.getByRole('button', { name: '加入個案用藥' });
    expect((secondButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(secondButton);
    await screen.findByRole('alert');

    fireEvent.change(input, { target: { value: '第一再選' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    expect((screen.getByRole('button', { name: '加入個案用藥' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(9);
  });

  it('does not render a late success for candidate A after selecting candidate B', async () => {
    const candidateB = { ...candidate, nhiCode: 'B200000002', nameZh: '第二測試藥' };
    let resolvePost!: (response: Response) => void;
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePost = resolve; }))
      .mockResolvedValueOnce(jsonResponse([{ ...candidateB, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(statement(), 200));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '第二' } });
    fireEvent.mouseDown(await screen.findByRole('option'));

    resolvePost(jsonResponse({ created: true, resource: statement() }, 201));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/第二測試藥/)).toBeTruthy();
  });

  it('does not render a late failure for candidate A after selecting candidate B', async () => {
    const candidateB = { ...candidate, nhiCode: 'B200000002', nameZh: '第二測試藥' };
    let rejectPost!: (reason?: unknown) => void;
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockResolvedValueOnce(jsonResponse(patient(), 200))
      .mockImplementationOnce(() => new Promise<Response>((_resolve, reject) => { rejectPost = reject; }))
      .mockResolvedValueOnce(jsonResponse([{ ...candidateB, source: undefined }]));
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication');

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '第二' } });
    fireEvent.mouseDown(await screen.findByRole('option'));

    rejectPost(new Error('late A failure'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/第二測試藥/)).toBeTruthy();
  });

  it('never renders an old patient result after the route changes', async () => {
    let resolvePatient!: (response: Response) => void;
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(jsonResponse([{ ...candidate, source: undefined }]))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePatient = resolve; }))
      .mockResolvedValueOnce(jsonResponse({ created: true, resource: statement() }, 201))
      .mockResolvedValueOnce(jsonResponse(statement(), 200));
    vi.stubGlobal('fetch', fetchSpy);
    interceptActive();
    render(<MemoryRouter initialEntries={['/cases/pat-1/medication']}><SwitchableMedicationRoute /></MemoryRouter>);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '有效' } });
    fireEvent.mouseDown(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: '加入個案用藥' }));
    fireEvent.click(screen.getByRole('button', { name: 'switch patient' }));
    resolvePatient(jsonResponse(patient(), 200));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/有效測試藥/)).toBeNull();
  });
});

describe('listActiveMedicationNhiCodes（個案在用優先來源）', () => {
  it('抽 NHI 碼、去重、濾非 active/非本病人', async () => {
    const entries = [
      statement(),
      statement({ id: 'ms-101' }), // 同碼 A100000001 → 去重
      statement({ id: 'ms-102', status: 'completed' }), // 非 active → 濾
      statement({ id: 'ms-103', subject: { reference: 'Patient/pat-2' } }), // 他病人 → 濾
      statement({ id: 'ms-104', medicationCodeableConcept: { coding: [{ system: NHI_SYSTEM, code: 'C300000003' }] } }),
    ];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ patientId: 'pat-1', total: entries.length, entries })));
    await expect(listActiveMedicationNhiCodes('pat-1')).resolves.toEqual(['A100000001', 'C300000003']);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/medication/statements/active?patientId=pat-1'),
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('非 opaque 不打請求；HTTP 錯誤丟', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(listActiveMedicationNhiCodes('王大明')).rejects.toThrow(/識別碼/);
    expect(spy).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 503)));
    await expect(listActiveMedicationNhiCodes('pat-1')).rejects.toThrow(/active|503/);
  });
});

describe('CaseMedicationPage 個案在用優先', () => {
  it('在用藥在候選中置頂並標「常用」（後端相關度之上再重排）', async () => {
    const candidateB = { ...candidate, nhiCode: 'B200000002', nameZh: '第二測試藥', source: undefined };
    const candidateA = { ...candidate, source: undefined }; // A100000001
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse([candidateB, candidateA])); // 後端序 B 在前
    vi.stubGlobal('fetch', fetchSpy);
    renderPage('/cases/pat-1/medication', [statement()]); // active 回在用藥 A100000001

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '測試' } });
    await screen.findByText('常用'); // 等在用優先套用（priorityCodes 到位）
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('有效測試藥'); // 在用 A 置頂
    expect(options[0].textContent).toContain('常用');
    expect(options[1].textContent).toContain('第二測試藥'); // B 在後
  });
});
