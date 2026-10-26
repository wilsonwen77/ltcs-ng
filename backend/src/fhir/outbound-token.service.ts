import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/configuration';
import { FhirUnavailableException } from '../common/authz-error';

/**
 * S4 A-prime：後端→HAPI 出站認證的 per-tenant client_credentials token 供應者。
 *
 * 設計：
 * - 依「請求租戶(partition 碼)」選用對應租戶的 client_credentials（PoC 重用 Lane-I 的 ltcsng-a/ltcsng-b）。
 *   取 token → 以租戶為 key 快取(含到期) → 到期自動刷新 → 呼叫端遇 401 可 invalidate 後重取。
 * - 保留 HAPI + BFF 雙層隔離：帶對應租戶 token，HAPI 仍照租戶 enforce；不依賴 system-bypass 跑資料流。
 * - 密鑰一律走環境/compose secret，絕不入碼。
 * - fail-closed：啟用出站認證卻缺 tokenUrl 或該租戶憑證 → 拒(擲 FhirUnavailableException)，
 *   絕不悄悄退成「無認證呼叫」。未啟用(本機/PoC HAPI 未上 SMART) → 回 null，呼叫端不帶 token。
 *
 * 未來(多租戶)：改用 OAuth2 token-exchange / 依 end-user token 換租戶 token，取代「每租戶一 client」。
 */
@Injectable()
export class FhirOutboundTokenService {
  private readonly logger = new Logger(FhirOutboundTokenService.name);
  private readonly cache = new Map<string, { token: string; expMs: number }>();

  constructor(private readonly config: AppConfig) {}

  private get ob() {
    return this.config.fhir.outbound;
  }

  /**
   * 取得指定租戶的出站 Bearer token。
   * @param partition 租戶/partition 碼 (如 'tenant-A')；空字串=DEFAULT(維運，非 P0 資料流)。
   * @returns token 字串；若出站認證未啟用則回 null (呼叫端不帶 Authorization)。
   */
  async getToken(partition: string): Promise<string | null> {
    if (!this.ob.enabled) return null; // 未啟用：本機/PoC 無 Keycloak → 不帶 token
    // fail-closed：啟用卻缺必要設定 → 拒，不得無認證外呼。
    if (this.ob.tokenUrl === '') {
      throw new FhirUnavailableException('outbound auth enabled but KEYCLOAK_TOKEN_URL missing (fail-closed)');
    }
    const cred = this.ob.clients[partition];
    if (!cred) {
      throw new FhirUnavailableException(
        `no outbound client credential for tenant '${partition || 'DEFAULT'}' (fail-closed)`,
      );
    }
    const now = Date.now();
    const hit = this.cache.get(partition);
    if (hit && hit.expMs > now) return hit.token;
    return this.fetchToken(partition, cred);
  }

  /** 呼叫端遇 401(token 過期/被撤) → 清該租戶快取，下次 getToken 重取。 */
  invalidate(partition: string): void {
    this.cache.delete(partition);
  }

  private async fetchToken(partition: string, cred: { clientId: string; clientSecret: string }): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.clientId,
      client_secret: cred.clientSecret,
    });
    // audience：Keycloak 一般由 client scope/mapper 設 aud；此處附帶為輔助，未設則省略。
    if (this.ob.audience !== '') body.set('audience', this.ob.audience);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.fhir.timeoutMs);
    let res: Response;
    try {
      res = await fetch(this.ob.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
        signal: controller.signal,
      });
    } catch (e) {
      // 連不到 token endpoint → fail-closed (不得無認證外呼)
      this.logger.warn(`token endpoint unreachable: ${(e as Error).message}`);
      throw new FhirUnavailableException(`token endpoint unreachable: ${(e as Error).name}`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      throw new FhirUnavailableException(`token endpoint status ${res.status} (fail-closed)`);
    }
    let parsed: { access_token?: unknown; expires_in?: unknown };
    try {
      parsed = JSON.parse(await res.text());
    } catch {
      throw new FhirUnavailableException('token endpoint non-JSON response (fail-closed)');
    }
    if (typeof parsed.access_token !== 'string' || parsed.access_token === '') {
      throw new FhirUnavailableException('token endpoint missing access_token (fail-closed)');
    }
    // expires_in(秒) → 快取到期；非數值則保守只用 60s。提早 skew 刷新。
    // 🔴 Minor (Codex S4)：skew 後有效壽命 <=0 時「不快取」(回剛取得的新鮮 token 用一次)，
    // 絕不 floor 成仍快取已逼近/超過到期的 token；正常 token(數百秒)不受影響。
    const expiresInSec = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 60;
    const effectiveMs = expiresInSec * 1000 - this.ob.skewMs;
    if (effectiveMs > 0) {
      this.cache.set(partition, { token: parsed.access_token, expMs: Date.now() + effectiveMs });
    }
    return parsed.access_token;
  }
}
