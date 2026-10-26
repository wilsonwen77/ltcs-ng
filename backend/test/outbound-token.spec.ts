import { FhirOutboundTokenService } from '../src/fhir/outbound-token.service';
import { HapiFhirClient } from '../src/fhir/fhir-client.service';
import { loadConfig } from '../src/config/configuration';
import { FhirUnavailableException } from '../src/common/authz-error';

/**
 * S4 A-prime：per-tenant 出站 client_credentials token provider + HapiFhirClient 帶 Bearer 接線。
 * 真 Keycloak 取 token 的端到端活證待切換窗口 (六矩陣真 HAPI)；此處以 mock fetch 驗邏輯/fail-closed。
 */
const ENABLED_ENV = {
  FHIR_OUTBOUND_AUTH_ENABLED: 'true',
  KEYCLOAK_TOKEN_URL: 'http://keycloak/realms/ltcsng/protocol/openid-connect/token',
  FHIR_TOKEN_AUDIENCE: 'ltcsng-fhir',
  FHIR_CLIENT_ID_A: 'ltcsng-a',
  FHIR_CLIENT_SECRET_A: 'secret-a',
  FHIR_CLIENT_ID_B: 'ltcsng-b',
  FHIR_CLIENT_SECRET_B: 'secret-b',
} as NodeJS.ProcessEnv;

const tokenRes = (access: string, expiresIn = 300) =>
  Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: access, expires_in: expiresIn }) });

describe('FhirOutboundTokenService (S4 A-prime per-tenant client_credentials)', () => {
  const origFetch = global.fetch;
  afterEach(() => { (global as any).fetch = origFetch; });

  it('未啟用(預設) → getToken 回 null (本機/PoC 不帶 token)', async () => {
    const svc = new FhirOutboundTokenService(loadConfig({}));
    expect(await svc.getToken('tenant-A')).toBeNull();
  });

  it('啟用但缺 KEYCLOAK_TOKEN_URL → fail-closed 擲錯 (不得無認證外呼)', async () => {
    const svc = new FhirOutboundTokenService(loadConfig({ ...ENABLED_ENV, KEYCLOAK_TOKEN_URL: '' }));
    await expect(svc.getToken('tenant-A')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('啟用但該租戶無憑證 → fail-closed 擲錯', async () => {
    const svc = new FhirOutboundTokenService(loadConfig({ ...ENABLED_ENV, FHIR_CLIENT_ID_A: '', FHIR_CLIENT_SECRET_A: '' }));
    await expect(svc.getToken('tenant-A')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('啟用+有憑證 → 取 token、送出正確 client_credentials 參數', async () => {
    const fn = jest.fn(() => tokenRes('tok-A'));
    (global as any).fetch = fn;
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    const tok = await svc.getToken('tenant-A');
    expect(tok).toBe('tok-A');
    const [, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    const body = String(init.body);
    expect(body).toContain('grant_type=client_credentials');
    expect(body).toContain('client_id=ltcsng-a');
    expect(body).toContain('client_secret=secret-a');
  });

  it('每租戶各自取 token (A/B 不混用)', async () => {
    (global as any).fetch = jest.fn((_url: string, init: RequestInit) =>
      String(init.body).includes('ltcsng-a') ? tokenRes('tok-A') : tokenRes('tok-B'),
    );
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    expect(await svc.getToken('tenant-A')).toBe('tok-A');
    expect(await svc.getToken('tenant-B')).toBe('tok-B');
  });

  it('快取：未到期第二次不再打 token endpoint', async () => {
    const fn = jest.fn(() => tokenRes('tok-A', 300));
    (global as any).fetch = fn;
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    await svc.getToken('tenant-A');
    await svc.getToken('tenant-A');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('到期 → 自動刷新 (時間推進跨過快取到期)', async () => {
    const fn = jest.fn(() => tokenRes('tok-A', 1)); // 1s TTL；floor 最少快取 1s(防 token 風暴)
    (global as any).fetch = fn;
    const base = Date.now();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(base);
    try {
      const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
      await svc.getToken('tenant-A'); // 取並快取到 base+1000
      nowSpy.mockReturnValue(base + 2000); // 推進 2s → 已過期
      await svc.getToken('tenant-A'); // 刷新
      expect(fn).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('invalidate → 清快取下次重取', async () => {
    const fn = jest.fn(() => tokenRes('tok-A', 300));
    (global as any).fetch = fn;
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    await svc.getToken('tenant-A');
    svc.invalidate('tenant-A');
    await svc.getToken('tenant-A');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('token endpoint 非 200 → fail-closed 擲錯', async () => {
    (global as any).fetch = jest.fn(() => Promise.resolve({ ok: false, status: 401, text: async () => 'bad' }));
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    await expect(svc.getToken('tenant-A')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('回應缺 access_token → fail-closed 擲錯', async () => {
    (global as any).fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ expires_in: 300 }) }));
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    await expect(svc.getToken('tenant-A')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('token endpoint 連不到 → fail-closed 擲錯', async () => {
    (global as any).fetch = jest.fn(() => Promise.reject(Object.assign(new Error('down'), { name: 'ECONNREFUSED' })));
    const svc = new FhirOutboundTokenService(loadConfig(ENABLED_ENV));
    await expect(svc.getToken('tenant-A')).rejects.toBeInstanceOf(FhirUnavailableException);
  });

  it('🟡 Minor(Codex S4)：負 skew 被 clamp 為 0，不得延長快取至 token 過期後', () => {
    const cfg = loadConfig({ ...ENABLED_ENV, FHIR_TOKEN_SKEW_MS: '-99999' });
    expect(cfg.fhir.outbound.skewMs).toBe(0); // clamp >=0
  });
});

/** HapiFhirClient 接線：啟用時操作帶對應租戶 Bearer；401 → invalidate 重取重試。 */
describe('HapiFhirClient 出站認證接線 (S4 A-prime)', () => {
  const origFetch = global.fetch;
  afterEach(() => { (global as any).fetch = origFetch; });
  const hdr = () => ({ get: () => null });
  const meta = () => Promise.resolve({ ok: true, status: 200, headers: hdr(), text: async () => JSON.stringify({ resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' }) });

  it('啟用 → read 帶租戶 A 的 Bearer token', async () => {
    const seen: Array<{ url: string; auth?: string }> = [];
    (global as any).fetch = jest.fn((url: string, init: RequestInit) => {
      if (url.includes('/token')) return tokenRes('tok-A');
      if (url.endsWith('/metadata')) return meta();
      seen.push({ url, auth: (init.headers as Record<string, string>)?.Authorization });
      return Promise.resolve({ ok: true, status: 200, headers: hdr(), text: async () => JSON.stringify({ resourceType: 'Patient', id: 'p1' }) });
    });
    const c = new HapiFhirClient(loadConfig(ENABLED_ENV));
    await c.read('tenant-A', 'Patient', 'p1');
    const op = seen.find((s) => s.url.includes('/Patient/'));
    expect(op?.auth).toBe('Bearer tok-A');
  });

  it('操作回 401 → invalidate 後重取 token 重試一次', async () => {
    let tokenFetches = 0;
    let opCalls = 0;
    (global as any).fetch = jest.fn((url: string) => {
      if (url.includes('/token')) { tokenFetches += 1; return tokenRes(`tok-${tokenFetches}`, 300); }
      if (url.endsWith('/metadata')) return meta();
      opCalls += 1;
      return opCalls === 1
        ? Promise.resolve({ ok: false, status: 401, headers: hdr(), text: async () => 'expired' })
        : Promise.resolve({ ok: true, status: 200, headers: hdr(), text: async () => JSON.stringify({ resourceType: 'Patient', id: 'p1' }) });
    });
    const c = new HapiFhirClient(loadConfig(ENABLED_ENV));
    const r = await c.read('tenant-A', 'Patient', 'p1');
    expect((r as any).id).toBe('p1');
    expect(tokenFetches).toBe(2); // 初次 + 401 後重取
    expect(opCalls).toBe(2); // 原呼叫 + 重試
  });

  it('未啟用 → 操作不帶 Authorization (維持現行行為)', async () => {
    let opAuth: string | undefined = 'UNSET';
    (global as any).fetch = jest.fn((url: string, init: RequestInit) => {
      if (url.endsWith('/metadata')) return meta();
      opAuth = (init.headers as Record<string, string>)?.Authorization;
      return Promise.resolve({ ok: true, status: 200, headers: hdr(), text: async () => JSON.stringify({ resourceType: 'Patient', id: 'p1' }) });
    });
    const c = new HapiFhirClient(loadConfig({}));
    await c.read('tenant-A', 'Patient', 'p1');
    expect(opAuth).toBeUndefined();
  });
});
