import { afterEach, describe, expect, it, vi } from 'vitest';
import { listLocationBoard } from '../api/location';

const LOCATION_EVENT_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-location-event';
const FLAG_SEVERITY_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-severity';
const FLAG_DATA_EXT = 'https://ltcs-ng.tw/fhir/StructureDefinition/flag-data';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function flag(opts: {
  id: string; event: string; subject: string; severity?: string; floor?: string; zone?: string; start?: string;
}) {
  const ext: Array<{ url: string; valueString: string }> = [];
  if (opts.severity) ext.push({ url: FLAG_SEVERITY_EXT, valueString: opts.severity });
  const data: Record<string, string> = {};
  if (opts.floor) data.floor = opts.floor;
  if (opts.zone) data.zone = opts.zone;
  if (Object.keys(data).length) ext.push({ url: FLAG_DATA_EXT, valueString: JSON.stringify(data) });
  return {
    resourceType: 'Flag', id: opts.id, status: 'active',
    subject: { reference: opts.subject },
    period: { start: opts.start ?? '2026-10-30T00:00:00Z' },
    code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: opts.event }] },
    extension: ext,
  };
}

describe('location board api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listLocationBoard：解析住民/人員事件＋嚴重度＋樓層區域', async () => {
    const entries = [
      flag({ id: 'l-1', event: 'fall-suspected', subject: 'Patient/pat-A1', severity: 'critical', floor: '3F', zone: 'A 區' }),
      flag({ id: 'l-2', event: 'dispatch-available', subject: 'Practitioner/prac-A1', severity: 'info' }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 2, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/location-events\/board$/);
    expect(rows).toHaveLength(2);
    const resident = rows.find((r) => r.id === 'l-1');
    expect(resident).toMatchObject({ event: 'fall-suspected', severity: 'critical', subjectKind: 'patient', subjectId: 'pat-A1', floor: '3F', zone: 'A 區' });
    const staff = rows.find((r) => r.id === 'l-2');
    expect(staff).toMatchObject({ event: 'dispatch-available', severity: 'info', subjectKind: 'practitioner', subjectId: 'prac-A1' });
  });

  it('listLocationBoard：依嚴重度排序（critical 在前）', async () => {
    const entries = [
      flag({ id: 'info-1', event: 'dispatch-available', subject: 'Practitioner/prac-A1', severity: 'info' }),
      flag({ id: 'crit-1', event: 'sos', subject: 'Patient/pat-A1', severity: 'critical' }),
      flag({ id: 'warn-1', event: 'geofence-exit', subject: 'Patient/pat-A2', severity: 'warning' }),
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 3, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(rows.map((r) => r.id)).toEqual(['crit-1', 'warn-1', 'info-1']);
  });

  it('listLocationBoard：非定位碼/非 active 不入；壞 data 不致崩', async () => {
    const entries = [
      flag({ id: 'ok', event: 'sos', subject: 'Patient/pat-A1', severity: 'critical' }),
      { resourceType: 'Flag', id: 'other-code', status: 'active', subject: { reference: 'Patient/pat-A1' }, code: { coding: [{ system: 'other', code: 'x' }] }, extension: [] },
      { resourceType: 'Flag', id: 'inactive', status: 'inactive', subject: { reference: 'Patient/pat-A1' }, code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: 'sos' }] }, extension: [] },
      { resourceType: 'Flag', id: 'bad-data', status: 'active', subject: { reference: 'Patient/pat-A2' }, period: { start: '2026-10-30T00:00:00Z' }, code: { coding: [{ system: LOCATION_EVENT_SYSTEM, code: 'immobility-suspected' }] }, extension: [{ url: FLAG_DATA_EXT, valueString: '{not-json' }] },
    ];
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 4, entries }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listLocationBoard();
    expect(rows.map((r) => r.id).sort()).toEqual(['bad-data', 'ok']);
    const badData = rows.find((r) => r.id === 'bad-data');
    expect(badData).toMatchObject({ floor: '', zone: '', severity: 'warning' });
  });

});

// 🔴 mock fallback / fail-closed：PROD 失敗一律丟、不退 mock；DEV 後端不可用退示範事件（lastSource=mock）。
// 作法同 fail-closed.test：stub import.meta.env 後 resetModules + 動態 import，使 config/location 以當輪環境重算。
async function loadLocation(env: Record<string, string | boolean> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as never);
  return import('../api/location');
}

describe('location board mock fallback（示範事件）', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('PROD + 後端 403 → 拋錯，不得退 mock（fail-closed）', async () => {
    const loc = await loadLocation({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'forbidden' }, 403)));
    await expect(loc.listLocationBoard()).rejects.toThrow();
  });

  it('PROD + 後端連線被拒 → 拋錯（fail-closed）', async () => {
    const loc = await loadLocation({ PROD: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(loc.listLocationBoard()).rejects.toThrow();
  });

  it('反向對照：DEV 後端不可用 → 退示範事件（lastSource=mock，含跌倒/SOS/離開範圍/調度）', async () => {
    const loc = await loadLocation({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const rows = await loc.listLocationBoard();
    expect(loc.lastSource).toBe('mock'); // 驗來源而非筆數，避免未來空 fixture 假紅
    const events = rows.map((r) => r.event).sort();
    expect(events).toEqual(['dispatch-available', 'fall-suspected', 'geofence-exit', 'sos']);
    // critical 在最前（fall 08:12 早於 sos 08:05 以時間降冪排在前）
    expect(rows[0]).toMatchObject({ event: 'fall-suspected', severity: 'critical' });
  });

  it('DEV + 後端 403 → 退示範事件（患者層失敗不致整頁紅字）', async () => {
    const loc = await loadLocation({ PROD: false });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'forbidden' }, 403)));
    const rows = await loc.listLocationBoard();
    expect(loc.lastSource).toBe('mock');
    expect(rows.length).toBeGreaterThan(0);
  });

  it('FORCE_MOCK（DEV + VITE_USE_MOCK=true）→ 不打後端直接示範事件', async () => {
    const loc = await loadLocation({ PROD: false, VITE_USE_MOCK: 'true' });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await loc.listLocationBoard();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(loc.lastSource).toBe('mock');
    expect(rows.length).toBe(4);
  });

  it('🔴 隱私：示範事件僅含樓層/區域脈絡、不含任何原始座標', async () => {
    const { LOCATION_BOARD_MOCK } = await import('../data/locationBoardMock');
    const serialized = JSON.stringify(LOCATION_BOARD_MOCK);
    expect(serialized).not.toMatch(/lat|lng|longitude|latitude|coord|geo(?!fence)/i);
    const loc = await loadLocation({ PROD: false, VITE_USE_MOCK: 'true' });
    const rows = await loc.listLocationBoard();
    // 列模型本身無座標欄位，只有 floor/zone 脈絡
    for (const r of rows) {
      expect(Object.keys(r)).not.toContain('coordinate');
      if (r.floor || r.zone) expect(typeof (r.floor + r.zone)).toBe('string');
    }
  });
});
