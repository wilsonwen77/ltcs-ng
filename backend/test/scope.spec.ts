import {
  parseScope,
  parseScopeList,
  scopesAllow,
  requiresPatientContext,
} from '../src/auth/scope';
import { SmartTokenService } from '../src/auth/smart-token.service';
import { loadConfig } from '../src/config/configuration';
import { AuthzForbiddenException } from '../src/common/authz-error';
import { mintToken, TENANT_A } from './fixtures';

describe('SMART v2 scope 解析', () => {
  it('解析 {level}/{Resource}.{cruds}', () => {
    const s = parseScope('patient/Observation.rs');
    expect(s).not.toBeNull();
    expect(s!.level).toBe('patient');
    expect(s!.resourceType).toBe('Observation');
    expect([...s!.ops].sort()).toEqual(['r', 's']);
  });

  it('支援萬用 resource 與 .*', () => {
    const s = parseScope('system/*.*')!;
    expect(s.resourceType).toBe('*');
    expect([...s.ops].sort()).toEqual(['c', 'd', 'r', 's', 'u']);
  });

  it('相容 v1 .read / .write', () => {
    expect([...parseScope('user/Patient.read')!.ops].sort()).toEqual(['r', 's']);
    expect([...parseScope('user/Patient.write')!.ops].sort()).toEqual(['c', 'd', 'u']);
  });

  it('非資源 scope 與語法錯誤回傳 null', () => {
    expect(parseScope('openid')).toBeNull();
    expect(parseScope('launch/patient')).toBeNull();
    expect(parseScope('patient/Observation.xyz')).toBeNull(); // 非法 cruds
    expect(parseScope('patient/Observation.rr')).toBeNull(); // 重複
    expect(parseScope('Observation.rs')).toBeNull(); // 缺 level
  });

  it('scopesAllow fail-closed：未授權 op 一律 false', () => {
    const scopes = parseScopeList('patient/Observation.rs');
    expect(scopesAllow(scopes, 'Observation', 'r')).toBe(true);
    expect(scopesAllow(scopes, 'Observation', 's')).toBe(true);
    expect(scopesAllow(scopes, 'Observation', 'd')).toBe(false); // 未授權刪除
    expect(scopesAllow(scopes, 'Patient', 'r')).toBe(false); // 未授權其他資源
  });

  it('requiresPatientContext：全為 patient-level 才需要', () => {
    expect(requiresPatientContext(parseScopeList('patient/Observation.rs'))).toBe(true);
    expect(requiresPatientContext(parseScopeList('user/Observation.rs'))).toBe(false);
  });
});

describe('SMART v2 token 驗證 (fail-closed)', () => {
  const svc = new SmartTokenService(loadConfig({}));

  it('合法 token → 解出 tenant/scope/patient', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'family', patient: 'pat-A1' });
    const ctx = svc.verify(t);
    expect(ctx.tenant).toBe(TENANT_A);
    expect(ctx.patient).toBe('pat-A1');
    expect(ctx.clientId).toBe('client-family');
  });

  it.each([
    ['缺 token', undefined, 'MISSING-TOKEN'],
    ['亂簽章', 'not-a-jwt', 'INVALID-TOKEN'],
  ])('%s → 403 %s', (_label, token, code) => {
    try {
      svc.verify(token as string | undefined);
      fail('應丟 403');
    } catch (e) {
      expect(e).toBeInstanceOf(AuthzForbiddenException);
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain(code);
    }
  });

  it('錯誤 issuer → 403 BAD-ISSUER', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'system', overrides: { iss: 'https://evil' } });
    expect(() => svc.verify(t)).toThrow(AuthzForbiddenException);
    try { svc.verify(t); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('BAD-ISSUER');
    }
  });

  it('錯誤 audience → 403 BAD-AUDIENCE', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'system', overrides: { aud: 'https://other' } });
    try { svc.verify(t); fail('應丟'); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('BAD-AUDIENCE');
    }
  });

  it('過期 → 403 EXPIRED', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'system', expiresInSec: -10 });
    try { svc.verify(t); fail('應丟'); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('EXPIRED');
    }
  });

  it('缺 tenant claim → 403 MISSING-TENANT', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'system', overrides: { tenant: undefined } });
    try { svc.verify(t); fail('應丟'); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('MISSING-TENANT');
    }
  });

  it('patient/ scope 但缺 patient context → 403 MISSING-PATIENT-CONTEXT', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'family' }); // family=patient/ scope 但不給 patient
    try { svc.verify(t); fail('應丟'); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('MISSING-PATIENT-CONTEXT');
    }
  });

  it('缺 client_id/azp → 403 MISSING-CLIENT', () => {
    const t = mintToken({ tenant: TENANT_A, role: 'system', overrides: { client_id: undefined, azp: undefined } });
    try { svc.verify(t); fail('應丟'); } catch (e) {
      expect(JSON.stringify((e as AuthzForbiddenException).getResponse())).toContain('MISSING-CLIENT');
    }
  });
});
