# Gate1 真關閉 + Gate5 上線 切換 Runbook（待窗口執行）

> 狀態：**規劃（未執行）**。這是唯一破壞性操作集合，執行前必備條件見 §0。
> 作者：Lane-I｜2026-10-23｜一次窗口做完：backend 併內網＋換 auth image＋移 8081＋
> partition-in-hashes＋$reindex＋bulk_export 啟用(Gate6)＋T1/T2/T3/T4＋Gate5/1 runtime E2E。可回滾。

## 0. 執行前必備條件（全滿足才動）
- [ ] Lane-B 的 BFF→FHIR 整合測試到**暫停點**（控制中樞協調確認）。
- [ ] 控制中樞喊「窗口」＋執行前**知會 Wilson**（唯一破壞性操作）。
- [ ] 備份：`cp docker-compose.yml docker-compose.yml.bak.<ts>`；記錄當前 image digest、容器狀態。
- [ ] 自建 image 已在（`docker images ltcsng-hapi-auth:v7.4.0-0.1.0`）。
- [ ] Keycloak realm 檔就緒（keycloak/realm-ltcsng.json，見 keycloak-compose-design.md §3）。
- [ ] 回滾方案確認（§5）。

## 1. 步驟（有序，每步驗證後才下一步）

### S1 起 Keycloak（新容器，先不碰 HAPI）
- compose 加 keycloak 服務（見 keycloak-compose-design.md §1），`docker compose up -d keycloak`。
- 驗：`curl -s 127.0.0.1:8082/realms/ltcsng/.well-known/openid-configuration` 回 200、含 jwks_uri；realm/client/scope/tenant-mapper 存在。

### S2 換 HAPI image + 啟攔截器 + partition-in-hashes（**重啟 HAPI**）
- docker-compose hapi-fhir 服務：
  - `image: ltcsng-hapi-auth:v7.4.0-0.1.0`
  - env 加：
    ```
    hapi.fhir.custom-interceptor-classes: com.ltcsng.fhir.LtcsngAuthorizationInterceptor
    LTCSNG_SMART_ISSUER: http://keycloak:8080/realms/ltcsng
    LTCSNG_SMART_JWKS_URI: http://keycloak:8080/realms/ltcsng/protocol/openid-connect/certs
    LTCSNG_SMART_AUDIENCE: ltcsng-fhir
    LTCSNG_SMART_TENANT_CLAIM: tenant
    hapi.fhir.partitioning.include_partition_in_search_hashes: "true"
    # Gate6：啟用 Bulk Data export（預設關；Lane-B 實測現況 $export=400 not-supported）
    hapi.fhir.bulk_export_enabled: "true"
    ```
- `docker compose up -d hapi-fhir`（recreate）。等 /metadata 200（約 40s）。
- 驗：攔截器載入（log）、/metadata 匿名 200、匿名讀 Patient→401。
- 驗（Gate6）：`/fhir/metadata` 的 CapabilityStatement 含 `$export`（system/group）operation（啟用成功）。
  ⚠️ partition-aware $export 行為有版本 nuance（系統 vs 群組匯出、是否只匯該 partition 未定）→由 T4 實證（§3）。

### S3 $reindex（partition-in-hashes 生效需重建索引）
- 觸發 `$reindex`（HAPI operation 或 reindex job），等完成。
- ⚠️ 大資料量耗時；PoC 資料小。驗 job 完成、無錯。

### S4 backend 併入內網 + 移除 8081 host port
- backend 容器化併入 infra_default（或設定 backend 走 `http://hapi-fhir:8080`）。
- docker-compose hapi-fhir **移除** `ports: 127.0.0.1:8081:8080`（只留 expose 8080 內網）。
- `docker compose up -d`。
- 驗：主機 `curl 127.0.0.1:8081/fhir/metadata`→**連線被拒**（Gate1 真關閉）；backend 經內網 hapi-fhir:8080 正常。

## 2. Gate5 runtime E2E（真 Keycloak 簽 token，6 矩陣）
用 Keycloak client_credentials/authorization_code 取真 JWT，對 HAPI（內網）測：
| # | 情境 | 期望 |
|---|---|---|
| ① 無 token 讀 Patient | 401 |
| ② 壞簽/竄改 token | 401 |
| ③ 過期/錯 aud/錯 iss | 401 |
| ④ A 租戶 token 讀 B 資源 | 403 + B 0 外洩 |
| ⑤ patient/X 讀 patient/Y | 403 |
| ⑥ 合法 token 讀自己 | 200 |
每項留命令+HTTP code+OperationOutcome（故意違規被擋實證）。

## 3. T1/T2 partition 受控測試（見 partition-conditional-uniqueness-EVAL.md §4-2）
- T1 conditional-create：A 建 identifier=X；B `If-None-Exist: identifier=X` → B 新建、不命中 A；B 搜 identifier=X 只見自己。
- T2 unique combo SP（若採用）：A/B 各建相同 claim id 皆成功（每租戶唯一）；同租戶重複→擋。
- T3 索引即時性（Lane-B ② #3）：寫一筆 Patient(identifier=X)→**立即**搜 `identifier=X` / `If-None-Exist: identifier=X` → 應即見（標準 SP 同步索引）；若延遲則與 Lane-B 釐清延遲來源（見 partition-conditional-uniqueness-EVAL.md §6）。
- T4 Bulk $export 租戶隔離（Gate6，與 Lane-B 合跑）：A 租戶發 `$export` → 結果**只含 A 的資源**；B 租戶 `$export` / 查詢 → **查無 A 的資料**（0 跨租戶外洩）。含「故意違規被擋」：B 試圖匯出 A → 不得見。若此 HAPI 版 $export 非 partition-aware（匯出跨租戶）→ 標 🔴，退回「BFF 層限定 + 不開放原生 $export」或升級方案，回報控制中樞。

## 4. 切換後驗收
- Gate1：匿名 host 8081 被拒（§1-S4 實證）。
- Gate5：6 矩陣故意違規全擋（§2）。
- 租戶隔離：T1 跨租戶不命中（§3）。
- backend 整合測試（Lane-B）改走內網後仍綠。
- 交 Codex 複審切換結果（含故意違規被擋實證）。

## 5. 回滾（任何步驟失敗）
- hapi-fhir `image:` 改回 `hapiproject/hapi:v7.4.0@sha256:f34b41f5...`、移除攔截器 env、partition-in-hashes、bulk_export_enabled、還原 `ports: 127.0.0.1:8081:8080`。
- `docker compose stop keycloak && docker compose rm -f keycloak`。
- `docker compose up -d`，驗 /metadata 200、backend 恢復。
- partition-in-hashes 回滾後若索引不一致：再 `$reindex` 回原狀。
- 從 docker-compose.yml.bak.<ts> 還原。

## 6. 紅線
- 全程只動本 compose（ltcsng-*）；不碰 Wilson 其他容器/原生服務。
- 執行前知會 Wilson、Lane-B 協調暫停點。
- backend 連線預設須指 **16379/內網 hapi-fhir:8080**，勿誤指原生 6379。
- 每個「已關閉/已授權」宣稱都要故意違規被擋實證，否則標未驗。
