import { Inject, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AuthzCode, AuthzForbiddenException } from '../common/authz-error';
import { SmartContext } from './smart-context';
import { parseScopeList, requiresPatientContext } from './scope';

/**
 * SMART on FHIR v2 token 驗證 (server 端、fail-closed)。
 * 決策邏輯為真：簽章 + iss + aud + exp + client + tenant + patient context。
 * PoC 用對稱 HS256；可改 mock JWKS / 非對稱，驗證流程不變。
 * 任一關鍵缺失 → 403 (依任務「缺關鍵一律 403」)。
 */
@Injectable()
export class SmartTokenService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.assertNonLocalHardening();
  }

  /**
   * 🔴 C-1 (Lane-p0 二審) fail-closed 啟動守門：
   * 偽造只需「預設/對稱密鑰」——Bearer 直接過 guard，不需 dev-token、不需 session。
   * 故守門範圍不限 production：**任何「非真本機 dev」的可達環境**(staging/preview/production/
   * 未設 NODE_ENV/任意值) 都 fail-closed——偵測到對稱(HS*) 或 預設/佔位/過短 secret → 拒絕啟動(throw)。
   * 僅 NODE_ENV='development'|'test' (真本機 dev/測試) 豁免，維持 PoC HS256。
   * 註：RS256/JWKS 完整佈線屬正式部署事項(P0 不做部署)；此處僅「拒啟」把關，部署時須補 RS256/JWKS。
   */
  private assertNonLocalHardening(): void {
    const env = process.env.NODE_ENV;
    const isLocalDev = env === 'development' || env === 'test';
    if (isLocalDev) return; // 真本機 dev/測試豁免

    // 🔴 Critical (Codex S4 r2)：P0 僅提供對稱 HS256 PoC，尚未佈建 RS256/JWKS 公鑰驗證基礎設施。
    // 非本機環境「一律拒啟」——不得假裝 RS256 可用(把任意長字串當公鑰放行＝跨租戶主金鑰破口)。
    // 分流只為訊息清楚；三條路徑最終都拒。正式部署佈 RS256/JWKS 後，於此放行非對稱已驗路徑。
    const { alg, secret } = this.config.smart;
    if (/^HS/i.test(alg)) {
      throw new Error('[config] 非本機環境禁用對稱 SMART 簽章(HS*)；拒絕啟動 (正式須 RS256/ES* + JWKS)');
    }
    if (this.isWeakOrDefaultSecret(secret)) {
      throw new Error('[config] 非本機環境 SMART 金鑰為預設/佔位/過弱；拒絕啟動 (避免可偽造 token)');
    }
    // RS256/ES* 但 P0 無 JWKS/公鑰驗證佈線 → 仍拒，不得以未驗證公鑰路徑啟動。
    throw new Error('[config] 非本機環境需 RS256/JWKS 公鑰驗證，P0 尚未佈建；拒絕啟動 (正式部署補 JWKS 後放行)');
  }

  private isWeakOrDefaultSecret(secret: string): boolean {
    const s = (secret ?? '').trim();
    if (s.length < 32) return true;
    const lowered = s.toLowerCase();
    return ['change-me', 'poc-dev', 'placeholder', 'example', 'secret-change'].some((m) => lowered.includes(m));
  }

  /** 驗證 raw JWT 並回傳已驗證的 SmartContext；失敗一律丟 AuthzForbiddenException。 */
  verify(rawToken: string | undefined): SmartContext {
    // 防 Minor-1：非字串(如 body.token 傳物件/數字) → 視為缺 token，fail-closed，不讓 trim() 丟 500。
    if (typeof rawToken !== 'string' || rawToken.trim() === '') {
      throw new AuthzForbiddenException(AuthzCode.MISSING_TOKEN, 'no bearer token');
    }

    let payload: jwt.JwtPayload;
    try {
      const decoded = jwt.verify(rawToken, this.config.smart.secret, {
        algorithms: [this.config.smart.alg as jwt.Algorithm],
        // 自行逐項檢查 iss/aud，錯誤碼才能穩定可辨 (QF-08)
      });
      if (typeof decoded === 'string') {
        throw new AuthzForbiddenException(AuthzCode.INVALID_TOKEN, 'opaque token not supported');
      }
      payload = decoded;
    } catch (e) {
      if (e instanceof AuthzForbiddenException) throw e;
      if (e instanceof jwt.TokenExpiredError) {
        throw new AuthzForbiddenException(AuthzCode.EXPIRED, 'token expired');
      }
      throw new AuthzForbiddenException(AuthzCode.INVALID_TOKEN, 'signature/format invalid');
    }

    // exp：jwt.verify 已擋過期，但缺 exp 也視為關鍵缺失 (fail-closed)
    if (typeof payload.exp !== 'number') {
      throw new AuthzForbiddenException(AuthzCode.EXPIRED, 'missing exp');
    }

    // issuer
    if (!payload.iss || payload.iss !== this.config.smart.issuer) {
      throw new AuthzForbiddenException(AuthzCode.BAD_ISSUER, `iss=${payload.iss ?? 'none'}`);
    }

    // audience：aud 可為字串或陣列，必須含設定的 FHIR resource server
    if (!this.audienceMatches(payload.aud)) {
      throw new AuthzForbiddenException(AuthzCode.BAD_AUDIENCE, `aud mismatch`);
    }

    // client：client_id 或 azp
    const clientId = (payload['client_id'] as string) ?? (payload['azp'] as string);
    if (!clientId) {
      throw new AuthzForbiddenException(AuthzCode.MISSING_CLIENT, 'no client_id/azp');
    }

    // tenant：C-01 逐物件授權的基準，缺則無法比對 → 403
    const tenant = (payload['tenant'] as string) ?? (payload['ltcs_tenant'] as string);
    if (!tenant) {
      throw new AuthzForbiddenException(AuthzCode.MISSING_TENANT, 'no tenant claim');
    }

    const rawScopeString = (payload['scope'] as string) ?? '';
    const scopes = parseScopeList(rawScopeString);

    const patient = payload['patient'] as string | undefined;
    // 只有 patient-level scope 時，必須帶 patient launch context
    if (requiresPatientContext(scopes) && !patient) {
      throw new AuthzForbiddenException(
        AuthzCode.MISSING_PATIENT_CONTEXT,
        'patient/ scope without patient context',
      );
    }

    return {
      tenant,
      clientId,
      patient,
      subject: (payload['fhirUser'] as string) ?? payload.sub,
      scopes,
      rawScopeString,
      issuer: payload.iss,
      expiresAt: payload.exp,
    };
  }

  private audienceMatches(aud: jwt.JwtPayload['aud']): boolean {
    const expected = this.config.smart.audience;
    if (!aud) return false;
    return Array.isArray(aud) ? aud.includes(expected) : aud === expected;
  }
}
