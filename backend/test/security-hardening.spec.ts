import * as jwt from 'jsonwebtoken';
import { SmartTokenService } from '../src/auth/smart-token.service';
import { isLoopbackAddr } from '../src/auth/dev-token.controller';
import { loadConfig } from '../src/config/configuration';
import { AuthzForbiddenException, AuthzCode } from '../src/common/authz-error';

/**
 * Lane-p0 複審「跨租戶主金鑰」風險鏈修正之實證 (C-1 / M-2)。
 * 每項含「故意違規被擋」：production 弱設定→拒啟；舊 8080 aud→拒驗。
 */
describe('C-1：SmartTokenService 非本機環境 fail-closed 啟動守門 (Codex r2 精修)', () => {
  const origEnv = process.env.NODE_ENV;
  afterEach(() => { if (origEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = origEnv; });

  it('🔴 故意違規：production + HS256 + 預設 secret → 拒啟 (throw)', () => {
    process.env.NODE_ENV = 'production';
    const cfg = loadConfig({ SMART_JWT_ALG: 'HS256', SMART_JWT_SECRET: 'poc-dev-secret-change-me-32bytes-min' });
    expect(() => new SmartTokenService(cfg)).toThrow(/非本機|對稱|HS/);
  });

  it('🔴 故意違規：staging(非 prod 非 dev) + 預設 secret → 拒啟 (守門不只 production)', () => {
    process.env.NODE_ENV = 'staging';
    const cfg = loadConfig({ SMART_JWT_ALG: 'HS256', SMART_JWT_SECRET: 'poc-dev-secret-change-me-32bytes-min' });
    expect(() => new SmartTokenService(cfg)).toThrow(/非本機/);
  });

  it('🔴 故意違規：NODE_ENV 未設 + 預設 secret → 拒啟 (無法證明本機 dev → fail-closed)', () => {
    delete process.env.NODE_ENV;
    const cfg = loadConfig({ SMART_JWT_ALG: 'HS256', SMART_JWT_SECRET: 'poc-dev-secret-change-me-32bytes-min' });
    expect(() => new SmartTokenService(cfg)).toThrow(/非本機/);
  });

  it('🔴 故意違規：非本機 + HS256 + 強 secret → 仍拒 (正式禁對稱簽章)', () => {
    process.env.NODE_ENV = 'production';
    const cfg = loadConfig({ SMART_JWT_ALG: 'HS256', SMART_JWT_SECRET: 'a'.repeat(48) });
    expect(() => new SmartTokenService(cfg)).toThrow(/對稱|HS/);
  });

  it('🔴 故意違規：非本機 + RS256 + 任意長字串 → 仍拒 (P0 無 JWKS，不得假裝 RS256 可用)', () => {
    process.env.NODE_ENV = 'production';
    const cfg = loadConfig({ SMART_JWT_ALG: 'RS256', SMART_JWT_SECRET: 'Z9'.repeat(40) });
    expect(() => new SmartTokenService(cfg)).toThrow(/JWKS|非本機/);
  });

  it('正向：development(真本機 dev) + 預設 HS256 → 放行 (PoC 本機不受影響)', () => {
    process.env.NODE_ENV = 'development';
    expect(() => new SmartTokenService(loadConfig({}))).not.toThrow();
  });

  it('正向：test(測試) + 預設 HS256 → 放行', () => {
    process.env.NODE_ENV = 'test';
    expect(() => new SmartTokenService(loadConfig({}))).not.toThrow();
  });
});

describe('M-3：dev-token loopback 綁定 (不信任可偽造 Host header)', () => {
  it('🔴 loopback 位址 → true；公網/未知位址 → false (遠端不可達)', () => {
    expect(isLoopbackAddr('127.0.0.1')).toBe(true);
    expect(isLoopbackAddr('::1')).toBe(true);
    expect(isLoopbackAddr('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddr('127.5.6.7')).toBe(true);
    expect(isLoopbackAddr('203.0.113.5')).toBe(false); // 公網 → 拒
    expect(isLoopbackAddr('10.0.0.3')).toBe(false); // 內網非 loopback → 拒
    expect(isLoopbackAddr('::ffff:203.0.113.5')).toBe(false);
    expect(isLoopbackAddr(undefined)).toBe(false);
  });
});

describe('M-2：SMART aud 預設對齊 ltcsng-fhir、拒絕舊 8080 別系統 aud', () => {
  const origEnv = process.env.NODE_ENV;
  afterEach(() => { if (origEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = origEnv; });

  it('預設 audience = ltcsng-fhir (非 http://localhost:8080/fhir)', () => {
    expect(loadConfig({}).smart.audience).toBe('ltcsng-fhir');
    expect(loadConfig({}).smart.audience).not.toBe('http://localhost:8080/fhir');
  });

  it('🔴 故意違規：token aud 指向舊 8080 別系統 → 驗證 403 BAD-AUDIENCE', () => {
    process.env.NODE_ENV = 'test';
    const cfg = loadConfig({});
    const svc = new SmartTokenService(cfg);
    const now = Math.floor(Date.now() / 1000);
    const badAudToken = jwt.sign(
      { iss: cfg.smart.issuer, aud: 'http://localhost:8080/fhir', exp: now + 3600, iat: now, client_id: 'c', tenant: 'tenant-A', scope: 'user/Patient.rs' },
      cfg.smart.secret,
      { algorithm: cfg.smart.alg as jwt.Algorithm },
    );
    const err = (() => { try { svc.verify(badAudToken); return null; } catch (e) { return e; } })();
    expect(err).toBeInstanceOf(AuthzForbiddenException);
    const resp = (err as AuthzForbiddenException).getResponse() as { code?: string };
    expect(resp.code).toBe(AuthzCode.BAD_AUDIENCE);
  });

  it('正向：aud = ltcsng-fhir → 驗證通過', () => {
    process.env.NODE_ENV = 'test';
    const cfg = loadConfig({});
    const svc = new SmartTokenService(cfg);
    const now = Math.floor(Date.now() / 1000);
    const okToken = jwt.sign(
      { iss: cfg.smart.issuer, aud: 'ltcsng-fhir', exp: now + 3600, iat: now, client_id: 'c', tenant: 'tenant-A', scope: 'user/Patient.rs' },
      cfg.smart.secret,
      { algorithm: cfg.smart.alg as jwt.Algorithm },
    );
    expect(svc.verify(okToken).tenant).toBe('tenant-A');
  });
});
