/**
 * 設定化組態 (QF: fail-closed friendly)。
 * 所有外部相依 (FHIR base URL、簽章秘鑰、issuer/audience) 皆可由環境覆寫，
 * PoC 期間 HAPI 可能未起 → base URL 設定化 + 下游失敗優雅處理 (見 fhir-client.service)。
 */
export interface AppConfig {
  port: number;
  fhir: {
    baseUrl: string;
    timeoutMs: number;
    /**
     * 出站認證 (S4 A-prime)：後端呼叫 HAPI 時依「請求租戶」取對應租戶的 client_credentials token。
     * - enabled=false(預設)：本機/PoC HAPI(8081) 未上 SMART → 不帶 token (維持現行行為)。
     * - enabled=true(切換窗口 compose 設)：fail-closed，取不到 token 即拒，不得退成無認證。
     * clients key = partition/租戶碼 (如 'tenant-A')；PoC 重用 Lane-I 的 ltcsng-a/ltcsng-b。
     * 多租戶未來改 token-exchange (見 FhirOutboundTokenService 註記)。
     */
    outbound: {
      enabled: boolean;
      tokenUrl: string;
      audience: string;
      /** token 到期前提早刷新的安全邊際(ms)，避免邊界時鐘誤差。 */
      skewMs: number;
      clients: Record<string, { clientId: string; clientSecret: string }>;
    };
  };
  smart: {
    alg: string;
    /** PoC：對稱簽章秘鑰 (HS256)。正式改非對稱 + JWKS。 */
    secret: string;
    issuer: string;
    audience: string;
  };
  tenant: {
    /** 資源 meta.security 標租戶所用的 system URI。 */
    securitySystem: string;
  };
  session: {
    /** BFF session cookie 名；存放已驗證的 SMART token (httpOnly，前端 JS 讀不到 → 消 XSS 竊 token)。 */
    cookieName: string;
    /** Secure 旗標：正式一律 true(限 HTTPS)；測試/本機可由 SESSION_COOKIE_SECURE=false 關閉。 */
    secure: boolean;
    /** SameSite：預設 strict 作為 CSRF 主防線 (跨站請求瀏覽器不送此 cookie)。 */
    sameSite: 'strict' | 'lax' | 'none';
  };
  cors: {
    /** 允許的來源白名單；搭配 cookie 憑證不得反射任意來源 (那是憑證洩漏/CSRF 洞)。 */
    allowedOrigins: string[];
  };
  deid: {
    /** 是否在寫入落地時強制去識別自由文字 (預設 true，fail-safe)。 */
    enabled: boolean;
    /** 人名 deny-list：出現在自由文字即抹為穩定假名。啟用時「必填」(fail-closed)。 */
    nameDenyList: string[];
    /** keyed pseudonym 的祕鑰 salt：防以姓名字典反查假名。啟用時「必填」。 */
    salt: string;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: parseInt(env.PORT ?? '3001', 10),
    fhir: {
      // 🔴 預設對齊「我方 HAPI」在 8081；本機 8080 是 Wilson 的 member-local 會員系統，
      // 未設 FHIR_BASE_URL 就啟動若打 8080 會誤讀/污染他系統 (Lane-I landmine)。
      // docker 內網切換窗口再設 FHIR_BASE_URL=http://hapi-fhir:8080/fhir。
      baseUrl: env.FHIR_BASE_URL ?? 'http://localhost:8081/fhir',
      timeoutMs: parseInt(env.FHIR_TIMEOUT_MS ?? '5000', 10),
      outbound: (() => {
        // per-tenant client 憑證：env 分租戶讀 (密鑰走 compose secret，絕不入碼)。
        // PoC 兩租戶明確對應；未設者不列入 map (啟用時缺對應 → provider fail-closed)。
        const clients: Record<string, { clientId: string; clientSecret: string }> = {};
        const addClient = (tenant: string, idKey: string, secretKey: string) => {
          const clientId = (env[idKey] ?? '').trim();
          const clientSecret = (env[secretKey] ?? '').trim();
          if (clientId !== '' && clientSecret !== '') clients[tenant] = { clientId, clientSecret };
        };
        addClient('tenant-A', 'FHIR_CLIENT_ID_A', 'FHIR_CLIENT_SECRET_A');
        addClient('tenant-B', 'FHIR_CLIENT_ID_B', 'FHIR_CLIENT_SECRET_B');
        return {
          enabled: env.FHIR_OUTBOUND_AUTH_ENABLED === 'true',
          tokenUrl: (env.KEYCLOAK_TOKEN_URL ?? '').trim(),
          audience: (env.FHIR_TOKEN_AUDIENCE ?? '').trim(),
          // 🔴 Minor (Codex S4 r2)：clamp >=0，避免負 skew 反而延長快取至 token 過期後。
          skewMs: Math.max(parseInt(env.FHIR_TOKEN_SKEW_MS ?? '30000', 10) || 0, 0),
          clients,
        };
      })(),
    },
    smart: {
      alg: env.SMART_JWT_ALG ?? 'HS256',
      secret: env.SMART_JWT_SECRET ?? 'poc-dev-secret-change-me-32bytes-min',
      issuer: env.SMART_ISSUER ?? 'https://auth.ltcs-ng.local',
      // 🔴 M-2 (Lane-p0 複審)：預設 aud 對齊 Keycloak 的 ltcsng-fhir；
      // 勿用 http://localhost:8080/fhir (8080 是 member-local 別系統，誤對齊=授權破口)。
      audience: env.SMART_AUDIENCE ?? 'ltcsng-fhir',
    },
    tenant: {
      securitySystem: env.TENANT_SECURITY_SYSTEM ?? 'https://ltcs-ng.tw/fhir/tenant',
    },
    session: (() => {
      const base = env.SESSION_COOKIE_NAME ?? 'ltcs_session';
      // 預設 Secure=true(fail-safe)，僅當明確設 'false' 才關 (本機 http / 測試)。
      const secure = env.SESSION_COOKIE_SECURE !== 'false';
      // sameSite 啟動驗證(Minor-2)：只允許 strict/lax/none；非法值 → 退回 strict(fail-safe)。
      const rawSameSite = (env.SESSION_COOKIE_SAMESITE ?? 'strict').toLowerCase();
      const sameSite = (['strict', 'lax', 'none'].includes(rawSameSite) ? rawSameSite : 'strict') as
        | 'strict'
        | 'lax'
        | 'none';
      // 非法組合 fail-closed：SameSite=None 必須 Secure，否則瀏覽器拒收且形同無 CSRF 防護。
      if (sameSite === 'none' && !secure) {
        throw new Error('[config] SESSION_COOKIE_SAMESITE=none 需搭配 Secure；拒絕不安全組合');
      }
      // __Host- 前綴防 cookie tossing(Major-2)：子網域/他路徑無法覆寫。
      // 前綴硬性要求 Secure+Path=/+無 Domain；故僅在 secure 時加前綴，dev(http) 用原名。
      const cookieName = secure ? `__Host-${base}` : base;
      return { cookieName, secure, sameSite };
    })(),
    cors: {
      // CSV 白名單；預設 Vite 本機開發來源。空字串/未設 → 僅預設值，不反射任意來源。
      allowedOrigins: (env.CORS_ALLOWED_ORIGINS ?? 'http://localhost:5173')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s !== ''),
    },
    deid: {
      // 預設開啟 (fail-safe)；僅當明確設 'false' 才關。
      // fail-closed 驗證 (啟用則名單+salt 必填) 在 DeidentificationService 建構子執行，
      // 使 loadConfig 保持純粹 (不讓其他設定測試誤觸)，而 app 啟動時仍會因缺設定而拒啟。
      enabled: env.DEID_ENABLED !== 'false',
      nameDenyList: (env.DEID_NAME_DENYLIST ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s !== ''),
      salt: (env.DEID_SALT ?? '').trim(),
    },
  };
}

export const APP_CONFIG = 'APP_CONFIG';
