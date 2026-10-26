# Keycloak 納入 compose — 設計片段（不起容器、不切換）

> Wilson/控制中樞 2026-10-23 拍板方案 A（Keycloak，對齊 ADR-002 成熟授權層）。
> 本檔**只設計**：compose 片段＋realm/client/scope＋與 HAPI 攔截器的接線。
> **先不起容器、不改 live compose、不切換**；等 Codex 過 image 複審＋Lane-B 窗口一起上。

## 1. compose 片段（提案，未加入 infra/docker-compose.yml）
```yaml
  # ===== 提案：SMART 授權伺服器（Keycloak）=====
  keycloak:
    image: quay.io/keycloak/keycloak:25.0   # 版本待鎖定+記 sha256（比照 ig-lock 紀律）
    container_name: ltcsng-keycloak
    command: ["start-dev", "--import-realm"]   # dev 匯入 realm；正式改 start + 外部 DB
    environment:
      KC_BOOTSTRAP_ADMIN_USERNAME: admin        # 僅 dev；正式走 secret
      KC_BOOTSTRAP_ADMIN_PASSWORD: "<dev-only>"
      KC_HEALTH_ENABLED: "true"
    volumes:
      - ./keycloak/realm-ltcsng.json:/opt/keycloak/data/import/realm-ltcsng.json:ro
    ports:
      - "127.0.0.1:8082:8080"   # 僅 loopback；對外邊界比照 HAPI
    # 與 HAPI 同網路 infra_default，HAPI 攔截器走內網 http://keycloak:8080 取 JWKS
```

## 2. HAPI 攔截器接線（切換時加到 hapi-fhir 服務 environment）
```yaml
    environment:
      # 啟用攔截器（image 已含 jar）
      hapi.fhir.custom-interceptor-classes: com.ltcsng.fhir.LtcsngAuthorizationInterceptor
      # 攔截器讀的 SMART 設定（SmartAuthConfig.fromEnv）
      LTCSNG_SMART_ISSUER: "http://keycloak:8080/realms/ltcsng"
      LTCSNG_SMART_JWKS_URI: "http://keycloak:8080/realms/ltcsng/protocol/openid-connect/certs"
      LTCSNG_SMART_AUDIENCE: "ltcsng-fhir"
      LTCSNG_SMART_TENANT_CLAIM: "tenant"
```
- 攔截器**只信任** issuer + jwks_uri，公鑰輪替由 RemoteJWKSet 自動處理。

## 3. realm / client / scope 設計（realm-ltcsng.json 待建）
| 項目 | 值/說明 |
|---|---|
| realm | `ltcsng` |
| issuer | `http://keycloak:8080/realms/ltcsng`（內網）/ 對外另設 |
| audience | `ltcsng-fhir`（client 或 audience mapper 設定） |
| client（後端服務） | `ltcsng-backend`，grant＝client_credentials（system/* scope） |
| client（前端 SMART app） | `ltcsng-webapp`，authorization_code+PKCE（patient/user scope） |
| scopes | `patient/*.read`、`user/*.read`、`system/*.*` 等 SMART scope 建為 client scope |
| tenant claim | protocol mapper 把使用者/機構的 tenant 寫入 JWT `tenant` claim（對應 HAPI partition 名） |

## 4. 待辦（切換前）
- [ ] 鎖定 Keycloak 版本 + sha256（比照 ig-packages.lock 紀律）。
- [ ] 產 realm-ltcsng.json（realm/client/scope/audience mapper/tenant mapper）。
- [ ] 攔截器 scope→rule 精細化：patient 限 compartment（需 patient claim + IIdType）。
- [ ] 端到端故意違規實證（真 Keycloak 簽發 token 跑 6 矩陣）。
- [ ] Codex 複審 + Lane-B 窗口，與「換 auth image＋移 8081」三件一起切換。

## 5. 紅線
- 起 Keycloak＝新增運行容器(L 級)、改 live compose＝破壞性 → **切換窗口前先回報控制中樞協調**，不自行啟動。
