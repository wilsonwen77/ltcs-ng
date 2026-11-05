# 隔離 HAPI 整合測試 — 一鍵重現 runbook

真 HAPI（含自訂授權/搜尋窄化攔截器）+ 隔離 Keycloak 的端到端租戶隔離整合測試。
完全獨立於正式 `infra/docker-compose.yml`，隔離 project / volume / 埠 / Keycloak realm；
資料為隔離測試用、非真人、非正式。對應 `backend/test/integration.hapi.spec.ts`（Gate#2）。

## 一次性準備（Keycloak realm + 2 租戶服務帳號）

```bash
# 1) 起隔離 stack（iso-pg / iso-keycloak / iso-hapi）
docker compose -p ltcsng-isohapi -f infra/isolated-hapi/docker-compose.isolated.yml up -d

# 2) bootstrap Keycloak realm ltcsng-test + client iso-test-a/-b（服務帳號 system/*.cruds）
#    secret 為 dev 預設，可用 ISO_TEST_A_SECRET / ISO_TEST_B_SECRET 覆寫。
docker exec -i iso-hapi-keycloak sh < infra/isolated-hapi/bootstrap-keycloak.sh

# 3)（切回自訂攔截器映像時）分區若尚未建，執行 provision-partitions.sh
#    已 preprovision（volume 持久）則設 HAPI_PARTITIONS_PREPROVISIONED=1 跳過。
```

persisted volume（`isohapi_pgdata` / `isohapi_kcdata`）會保留 realm 與分區，之後重跑只需 `up -d`。

## 跑整合測試

環境變數集中在 **`integration.env`（已 gitignore，不入版）**；值來自上方 compose 埠與 bootstrap client。

```bash
cd backend
set -a; source ../infra/isolated-hapi/integration.env; set +a   # 載入 REQUIRE_HAPI + 出站 Keycloak 憑證
NODE_OPTIONS=--max-old-space-size=4096 npm run test:int:hapi
```

- `REQUIRE_HAPI=1`：HAPI 未起或 BFF 不可寫 → **大聲 FAIL，不給假綠**（非靜默 skip）。
- 連接關鍵：`FHIR_OUTBOUND_AUTH_ENABLED=true` + `KEYCLOAK_TOKEN_URL` + `FHIR_CLIENT_ID/SECRET_A/B`
  讓 BFF 以 per-tenant `client_credentials` 取 RS256 token 出站打 HAPI；缺任一即 BFF 不可寫 → 測試 FAIL。
- 實測綠：39 passed / 1 skipped（skip＝需隔離 Keycloak 直打憑證的 B1 直驗，非本機路徑）。

## 收工（釋放資源）

```bash
docker compose -p ltcsng-isohapi -f infra/isolated-hapi/docker-compose.isolated.yml down   # 保留 volume
# 連資料一併清：加 -v
```

## 紅線

- `bootstrap-keycloak.sh` 與 `integration.env` 含測試 secret → **gitignore、永不入版**。
- 僅隔離測試環境；絕不碰正式 `ltcsng-hapi / ltcsng-keycloak / ltcsng-pg`。
