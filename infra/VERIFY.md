# infra 實測驗證（VERIFY）

> 執行者：子代理1（DevOps/FHIR 基礎設施）｜時間：2026-10-22 ~17:58 台北（UTC 09:57）
> 範圍：只動 `infra/`。證據為本機實測，命令與 exit code 如下。

## 結論（一句話）
HAPI FHIR 核心成功啟動，`/fhir/metadata` 回 **HTTP 200 + CapabilityStatement + FHIR 4.0.1**；因主機埠衝突，HAPI 對外埠由 8080 改為 **8081**。

## 1. 啟動結果
| 容器 | 映像 | 狀態 | 對外埠 |
|---|---|---|---|
| ltcsng-hapi | hapiproject/hapi:v7.4.0 | Up (healthy path 200) | **8081→8080** |
| ltcsng-pg | postgres:16 | Up (healthy) | 不對外（內網 postgres:5432） |
| ltcsng-redis | redis:7 | Up | 16379→6379 |

映像 digest（證據固定）：
```
hapiproject/hapi:v7.4.0  sha256:f34b41f5002665f384cf344da2d8e653025bd095aa37aa6f5a9d6dc0dac75684
postgres:16              sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171
redis:7                  sha256:44960b3100c48159a66d28c18b0588c193492e25f7551d60e51dd464fc3eca5b
```

## 2. /metadata 實測（核心驗收）
命令：
```bash
curl -s -D - -o meta.json -w "HTTP_CODE=%{http_code}" http://localhost:8081/fhir/metadata
```
實測輸出：
```
HTTP/1.1 200
Content-Type: application/fhir+json;charset=UTF-8
HTTP_CODE=200
```
CapabilityStatement 關鍵欄位（解析 meta.json）：
| 欄位 | 值 |
|---|---|
| resourceType | **CapabilityStatement** |
| status | active |
| **fhirVersion** | **4.0.1 (R4)** |
| software | HAPI FHIR Server 7.4.0 |
| rest.mode | server |
| 支援 resource 型別數 | 146 |
| format | application/fhir+json, application/fhir+xml, ttl, html ... |

就緒耗時：容器啟動後約 40 秒內 `/metadata` 轉為 200（輪詢紀錄 attempt1-3 = 000，第 4 次 = 200）。

## 3. conformance 基線鎖定（見 ig-packages.lock.json）
registry 連通性實測（2026-10-22, https://packages.fhir.org）：
| 套件 | 版本 | HTTP | 狀態 |
|---|---|---|---|
| hl7.fhir.r4.core | 4.0.1 | 200 | 可載入 |
| tw.gov.mohw.twcore | 1.0.0 | 200 | 可載入 |
| hl7.fhir.uv.sdc | 3.0.0 | 200 | 可載入（版本待對相依樹確認）|
| **tw.iii.ltc** | **1.1.0** | **404** | **🔴 公開 registry 無此套件，須本機 tarball** |

> 注：lock 檔的 sha256 integrity 欄位目前為 TODO（版本鎖定已完成，完整 integrity 鎖定待下載套件後補 hash）。

## 4. 遇到的坑與處置（埠衝突）
本機已有多個正式/他 session 服務，造成三次埠衝突，均以「改對外埠、絕不停他人服務」處置：
1. **5432（Postgres）**：被原生 Windows PostgreSQL 16 佔用 → 先試改 15432 仍被佔 → 最終**移除 postgres 對外埠**（HAPI 走 docker 內網連庫，不需主機埠）。
2. **6379（Redis）**：被原生 Windows Redis 佔用 → 改 **16379**。
3. **8080（HAPI）**：被 Wilson 正式容器 `member-local-app-1`（會員系統）佔用 → 改 **8081**。
   - 期間 `docker compose down` 被品質聯邦 LIVE 服務保護閘正確攔截，全程未停任何他人容器。

## 5. Integrity-lock 完成驗證（2026-10-23, lockRevision 2, Lane-G 稽核修正）
背景：lockRevision 1 全套件 `sha256=TODO`、`verified=false`，僅 version-pin；且相依樹有誤。
本輪自 `https://packages.fhir.org` 下載 7 套件 + 本機 tarball(tw.iii.ltc) 計算真 sha256，並由各 `.tgz` 內 `package/package.json` 遞迴解析相依（conformance 裁剪閉包：example-only 套件刻意排除，詳見 lock `resolutionPolicy`/`excluded[]`）。
Codex 非作者複審（lockRevision 3, 2026-10-23）：sha256 8/8 **PASS**（python 重算 shaOK:true）；退修一項純用詞（「完整閉包」↔排除 examples 矛盾）已修為「conformance 裁剪閉包」。

實測比對（lock.sha256 vs 實檔 sha256，全 8 套件）：**ALL_MATCH**、JSON valid、`integrity.verified=true`。
| 套件 | 版本 | sizeBytes | sha256(前12) | 比對 |
|---|---|---|---|---|
| hl7.fhir.r4.core | 4.0.1 | 12815597 | ebd7731df7d3 | OK |
| hl7.terminology.r4 | 7.4.0 | 4880564 | 1dc558c204f5 | OK（原漏列，補入） |
| tw.gov.mohw.twcore | 1.0.0 | 2860537 | a9ea37f16ea1 | OK |
| tw.iii.ltc | 1.1.0 | 5730311 | 6c6598da7610 | OK（本機 tarball，registry 404） |
| hl7.fhir.uv.extensions.r4 | 5.3.0 | 811403 | dfbc3ac95df9 | OK（原誤填 5.1.0→校正） |
| hl7.fhir.uv.sdc | 3.0.0 | 798211 | be5c3f0a7f82 | OK（由 twcore 拉入，非 tw.iii.ltc） |
| hl7.fhir.uv.ips | 1.1.0 | 1065103 | 403c41411018 | OK（原漏列，twcore 遞移相依） |
| fhir.dicom | 2022.4.20221006 | 614304 | 117a6137c7f0 | OK（原漏列，ips 遞移相依，閉包終點） |

版本衝突 highest-wins：terminology {7.4.0/7.1.0/7.0.0/5.0.0}→7.4.0；extensions {5.3.0/5.2.0}→5.3.0。
排除：`hl7.fhir.r4.examples#4.0.1`（SDC 相依，範例包非 profile 驗證所需，理由記於 lock `dependencyResolution.excluded`）。

## 6. Gate 1 邊界現況（perimeter，誠實記錄 2026-10-23）
> 本節更正 PROGRESS 曾有的 over-claim（「匿名 curl 8081 被拒」）。
> ⬇️ 本節為「切換前」現況存證（8081 當時仍在）。**Gate 1 已於 §9 於全綠後真正關閉（移除 8081）**，請以 §9 為最新端態。

實測現況（唯讀查證，未改 compose、未重啟）：
| 項目 | 實測 | 判讀 |
|---|---|---|
| HAPI 對外綁定 | `127.0.0.1:8081->8080`（docker ps，Up 15h+） | 綁 loopback、**非** 0.0.0.0 |
| LAN 匿名存取 | 僅綁 127.0.0.1 → 外網/LAN 連不到 | ✅ LAN perimeter 已擋 |
| 本機 loopback 匿名 | `curl http://127.0.0.1:8081/fhir/metadata` → **HTTP 200**（exit0） | 🔴 本機匿名直連 HAPI **仍通**、dev-only |
| 容器網路 | `infra_default` bridge，HAPI 別名 `hapi-fhir`/`ltcsng-hapi`（inspect） | backend 併入此網路即可走 `http://hapi-fhir:8080` 內網 |
| backend/BFF | NestJS 在 host 跑、連 localhost:8081，未併入 compose | 整合測試依賴 8081，故本輪不得拔埠 |

### 6.1 實測證據（2026-10-23，非破壞：臨時 `--rm` 容器 + host curl，未改 compose/未重啟）
**A. 內網連通（容器掛 `infra_default` → `hapi-fhir:8080`）**
```
$ docker run --rm --network infra_default postgres:16 bash -c 'getent hosts hapi-fhir; <raw HTTP GET /fhir/metadata via /dev/tcp>'
172.23.0.4      hapi-fhir                 # DNS 別名解析成功
HTTP/1.1 200                              # 內網 HTTP 可達
X-Powered-By: HAPI FHIR 7.4.0 REST Server (FHIR 4.0.1/R4)
TCP_CONNECT_OK   (exit=0)
```
→ ✅ backend 容器只要加入 `infra_default` 即可走 `http://hapi-fhir:8080` 內網，不需 host 埠。

**B. LAN 匿名被拒 vs loopback（證明僅綁 127.0.0.1）**
```
LAN_IP=100.92.37.40 （本機非 loopback 介面）
$ curl http://100.92.37.40:8081/fhir/metadata   → HTTP_CODE=000 (exit28, 連不上/timeout)   # LAN 不可達 ✅
$ curl http://127.0.0.1:8081/fhir/metadata       → HTTP_CODE=200 (exit0)                    # loopback dev-only 仍通 🔴
```
→ ✅ HAPI 僅在 loopback 介面監聽、任何非 loopback 介面(LAN)不可達；🔴 但本機 loopback 匿名仍 200，須靠 Gate 5 auth 關閉。

**Gate 1 關閉策略（控制中樞 2026-10-23 裁定）**：Gate 1 真正關閉**與 Gate 5（HAPI SMART auth）綁定**——HAPI 上 auth 後，匿名 loopback 直連即被 auth 擋掉，無需為關埠而中斷 dev/整合測試。
**目標端態（三件於協調窗口一起做）**：① backend 併入 compose 內網 ② HAPI 上 SMART auth ③ 移除 8081 host port。觸發條件＝Wilson 裁示 image:是 ＋ Lane-B 整合測試告段落。
**本輪刻意不動**：docker-compose 埠、HAPI 重啟（Lane-B 正跑 Gate2/3 整合測試，現非窗口）。

## 7. Redis AOF durable（Gate7 Redis 層，2026-10-23，與 Lane-R 合驗）
compose 已開 `--appendonly yes` + `redisdata:/data` volume。實測：
- **真重啟實證**（run_id 無歧義）：`docker restart ltcsng-redis` → run_id 623625…→72177f…、uptime→1（進程確實 cycle；註：`docker compose restart` 在本機未真 cycle，須用 `docker restart`）。
- **AOF 持久有效**：重啟後純 SET key（ltcs:test:*/dedupe:*）全數 AOF 重放還原。
- **Lane-R 認定**：重啟後 AOF-PROOF-2 job 仍 state=waiting（AOF gen .3 重放）→ **Gate7 durable「Redis graceful 重啟不丟」成立**。
- config：appendonly=yes、appendfsync=**everysec**、aof-use-rdb-preamble=yes、dir=/data。
- 環境註記：主機另有原生 Windows Redis(redis-server.exe) 聽 6379；本案 docker redis 對外 **16379**，各 lane 連線須指 16379。
- ✅ **fsync 策略＝A（everysec）定案**（Wilson/控制中樞 2026-10-23；PoC 夠用、災難視窗<1s）。
  🟡 正式上線前評估：B=`appendfsync always`（零遺失、效能代價）或 C=多副本/Sentinel(HA)。本輪不動。

## 8. 切換窗口（Gate5 SMART + Gate1 收尾 + Gate6）進度（2026-10-23）
S1-S4 以自建 image `ltcsng-hapi-auth:v7.4.0-0.1.0`（含 LtcsngAuthorizationInterceptor）＋ Keycloak(ltcsng realm) 執行：
- **Gate5 SMART 授權**：真 SMART 攔截器 runtime 生效（無 token→401、壞簽/alg=none/HS256/未知 kid→401、aud/iss/exp 驗、跨租戶→403）。經 Codex 四輪異質審（R1 跨租戶提權、R2b 匿名 metadata、M-7 最小權限 reindex）全修並通過，附 runtime 陰性活證＋突變證明；interceptor 33 單元測試綠。
- **租戶隔離**：六矩陣 + T1-T3（read/search/history）跨租戶實證：A 建資料、B read/search/history 全 403/0、A 見自己。partition-in-hashes 啟用。
- **admin 維運**：$reindex 綁專用 claim `ltcsng_admin`（非任何 SMART scope）；partition-management 不授權（break-glass）。
- 🟡 **Gate6 $export（Wilson 裁 A/B）**：HAPI native bulk export 在 URL_BASED partitioning 下 batch job 內部寫 Binary 無 partition→`validateRequestPartitionNotNull` 失敗/hang（HAPI v7.4 已知互斥）→**停用 `hapi.fhir.bulk_export_enabled=false`**；正向匯出列 **P0 後待實作 C（BFF search 組裝）**（Lane-B 現 `exportNdjson` 為 native-proxy、native 關→真 HAPI 503；C 尚未實作）。
  ⚠️ 誠實註記：cross-tenant.e2e-spec.ts 的「$export 正向 supervisorA→僅A」是對 **FakeStore(mock)** 跑的、**不證真 HAPI**；native 關後真 HAPI 正向匯出**未證**。負向（跨租戶/leaky→403、patient-level→403）已證。
  - 📌 **精準殘留（控制中樞 2026-10-23 要求）**：**$export 正向內容隔離在真 HAPI 未證（mock 綠不算）**，真 HAPI 正向測試已 skip（§9 的 7 skipped 之一）；待 **P0 後實作 C（BFF search 組裝）** 才能真證正向雙向隔離。export 最終裁 **B**（正向 skip、C 列 P0 後）。
- 🟢 **殘留已結**：Lane-B BFF flags 跨租戶讀誤映已修（B 讀 A → 乾淨 403 CROSS-TENANT，非 5xx）；8081 host port 已於全綠後移除（見 §9）。

## 9. Gate1 真關閉（移除 8081，2026-10-23，全綠後執行）
觸發＝重跑真 HAPI 整合「全綠」後（Wilson「8081 裁 B，等全綠」）。
- **重跑結果**：`ltcsng-bff-test`（含 Lane-B flags 404 修正）對內網真 HAPI → **12 套件、199 passed / 7 skipped / 0 failed**（10.4s）。
  - 關鍵核對：`flags` 跨租戶 **B 以 A dedupeKey upsert → 403 CROSS-TENANT**（乾淨、非 5xx）；`fhir-client` HAPI 403→403/404→404/401→503 狀態映射全過；`integration.hapi.spec.ts` 真 HAPI A 寫 B 讀不到、chained/_include 隔離、patient-scope 跨病人 403、claims 原子去重、flags 持久+隔離、$export 授權矩陣全過。**無任何跨租戶洩漏**（紅線未觸發）。
  - 7 skipped＝已知限制（Gate6 native $export 正向內容 §8、Gate5 六矩陣待切換窗口），非失敗。
- **動作**：docker-compose `hapi-fhir` 移除 `127.0.0.1:8081:8080`（註解保留以供回滾），保留 `expose: 8080`；`docker compose up -d --force-recreate hapi-fhir`。
- **移除後實證**：
  ```
  $ docker ps --format '{{.Names}} {{.Ports}}' | grep hapi
    ltcsng-hapi   8080/tcp                      # 僅內網 expose、零主機埠綁定 ✅
  $ curl --max-time 5 http://127.0.0.1:8081/fhir/metadata
    HTTP:000  curl exit=7 (CURLE_COULDNT_CONNECT)   # 匿名主機連 8081 → connection refused ✅
  $ docker run --rm --network infra_default curlimages/curl -s -w '%{http_code}' http://hapi-fhir:8080/fhir/metadata
    200                                           # 內網 BFF 路徑未斷（metadata 匿名為設計允許，資源仍需授權）✅
  $ curl http://127.0.0.1:8083/health → HTTP:200  # BFF 撐過 recreate、REQUIRE_HAPI retry 生效 ✅
  ```
- **端態主機埠面**：hapi＝內網專用(無主機埠)；bff＝`127.0.0.1:8083`(loopback、受授權)；keycloak＝`127.0.0.1:8082`(loopback)；pg＝內網專用。
- ✅ **Gate1 真關閉成立**：HAPI 無任何未認證外部入口（LAN 不可達 + 本機 8081 connection refused），唯一 FHIR 入口經 BFF 授權層。
  ✅ **殘留已結(2026-10-23，S-fix)**：`ltcsng-redis` 由 `0.0.0.0:16379` 收斂為 **`127.0.0.1:16379`**（僅 loopback）。四項實證：① `docker ps`＝`127.0.0.1:16379->6379`；② 內網 `redis:6379` PING→PONG（bff/reconcile 未斷）；③ 本機 `127.0.0.1:16379` PING→PONG；④ LAN `100.92.37.40:16379`→**Connection timed out**（不再對區網開）。未設密碼（控制中樞僅裁綁 loopback、不動 Lane-R/B 連線字串）。

## 12. Batch1-6 真 HAPI 整合 A-run（2026-10-24，Lane-I 網內跑、Lane-B 覆核接受）
Docker 儲存修復後，p0b 被卡於 host 無出站憑證→改 A：Lane-I 於 compose 網內跑全整合。
- **指令**：`docker run --rm --network infra_default --env-file ./secrets/bff.env -e REQUIRE_HAPI=1 -e HAPI_BASE_URL=http://hapi-fhir:8080/fhir -e FHIR_OUTBOUND_AUTH_ENABLED=true -e KEYCLOAK_TOKEN_URL=http://keycloak:8080/realms/ltcsng/protocol/openid-connect/token -e FHIR_TOKEN_AUDIENCE=ltcsng-fhir -e SMART_AUDIENCE=ltcsng-fhir -e FHIR_CLIENT_ID_A=ltcsng-a -e FHIR_CLIENT_ID_B=ltcsng-b ltcsng-bff-test`（不傳 DEID_NAME_DENYLIST，用測試 sentinel）。
- **結果**：**18 suites、359 passed / 7 skipped / 0 failed**。含 outbound-token/bypass/security/scope/fhir-client/bootstrap/deid/claims/cross-tenant/flags/batch12-crud/session-cookie/b4-careplan/intake-case/assessment-observation/**b6-service-emar/b5-schedule**/integration.hapi。7 skipped＝既知限制（Gate5 六矩陣待切換窗口/Gate6 native $export partition×bulk 互斥）。
- **Lane-B 覆核接受（QF-14）**：host 獨立 FakeStore 單元 334 passed/32 skipped/0 failed（零碼回歸）；差值對帳 359−334＝25＝網內轉綠的 itHapi 數（32 skip−7 既知＝25）✓ 自洽。真 HAPI 段 Lane-B 無法自跑（Gate1 無主機埠、無出站憑證、不得重開 forward），以本 A-run 為 evidence、覆核設定正當性+算術自洽。
- 涵蓋：Gate#2 隔離、Batch1-2 r3 CRUD/DELETE/intake 交易、Batch3 評估、Minor-2 bundle/conditional、Batch4 照護計畫、Batch5 排班/派工/交班、Batch6 服務紀錄/eMAR——跨租戶隔離/去敏/冪等/交易原子/fail-closed 全綠。
- 註：此 run 的 HAPI image 已含 patient-compartment guard + SearchNarrowing；BFF 走 user/*.* client_credentials（非 patient-scope）→ guard 不觸發、不影響整合。

## 10. 攔截器 DELETE＋transaction 授權（Batch1-2 r3，2026-10-23，Wilson 授權 L/security）
根因：出站 token smart_scope 僅 5 型 + 攔截器缺 DELETE/transaction 規則 → HAPI-0333 denyAll。修法分三層：
- **Keycloak**：ltcsng-a/b `smart-scope-v2` mapper 擴為 `user/*.*`（舊值存 scratchpad 回滾）。
- **攔截器 SmartScopeMapper**：① DELETE——`write`/`*`/「cruds 含 d」才建 `.delete()` 規則，**patient-scope 不建 delete**（硬約束）；跨租戶刪由攔截器 URL 租戶檢查擋。② transaction——`txnAllowed`（有資源 scope 才放行）下加 `.transaction().withAnyOperation().andApplyNormalRules()`（Wilson 裁示型，禁裸 withAnyOperation）；空 scope→落 denyAll。
- **單元測試**：SmartScopeMapperTest 擴至 15（含 delete 計數、`user/X.d`=4、`user/*.*`=9、patient-scope 無 delete、txn present/absent）；全模組 37 綠。
- **真 HAPI r3（5 測）**：**全 5 綠**（CRUD✅、DELETE 守衛✅[含 Lane-B 410→GoneException 映射修]、intake 交易原子✅、冪等✅、跨租戶隔離✅）＝Batch1-2 真端到端可用里程碑。
- **硬性陰性活證**（直打 HAPI）：P1 合法本租戶 transaction→200；P2 跨租戶 transaction(A→/tenant-B)→**403**「跨租戶拒絕 token.tenant=tenant-A request.tenant=tenant-B」；P3 混 partition(tenant-A txn 參照 tenant-B Patient)→**400 擋**；r3「A 經 txn 開案→B 讀→403」綠。
  - ⚠️ **精確敘述（Codex Minor-1 更正）**：租戶邊界**不是**「每筆 entry 重比 token.tenant」。租戶由三機制保證：① 外層 URL 租戶檢查（`/fhir/tenant-A` vs token.tenant，**整次請求比對一次**）② 整個 Bundle 在同一 RequestDetails/partition 執行 ③ `allow_references_across_partitions=false` 擋跨 partition 參照。`andApplyNormalRules` 對每筆 entry 重套的是 **scope/動詞/patient-compartment** 規則（**非** tenant）。淨結果無跨租戶逃逸（P1-P3 實證），但勿寫成「逐 entry 重做租戶檢查」。
- **突變證明**：停用 transaction+delete 規則 → 7 單元測試轉紅（txnRule_present、delete 計數、wildcard、system…）→ 測試確實鎖行為。
- 🟢 **R3-2 DELETE 已綠**：Lane-B 修 fhir-client（HAPI 410 Gone→GoneException／delete 接受 410 為冪等成功），244 passed；重建含此修的 bff test image 後 r3 全 5 綠。
- 🟢 **Codex 非作者異質審 VERDICT：通過（Critical 0／Major 0／Minor 2）**。結論：主要安全邊界成立、未發現跨租戶 DELETE／transaction 逃逸。
  - 🟠 **Minor-1**（已於上行更正用詞）：租戶非逐 entry 重檢。
  - 🟠 **Minor-2（證據缺口，非已證漏洞，不阻擋通過）**：缺直接真 HAPI 的 batch／絕對 `entry.request.url`／conditional DELETE／patient-scope transaction DELETE／巢狀 Bundle 回歸測試。建議 Lane-B 補（屬 backend 測試檔；授權行為為本攔截器）。

## 11. 官方 HL7 FHIR Validator 上線（infra/validator/，2026-10-24，Wilson 授權①、解鎖 Lane-G）
加法、獨立容器，不碰運行中 HAPI、無主機埠、不寫資料（紅線：不對接正式政府/環境）。
- **可重現**：Dockerfile 多階段，fetch 階段釘 `validator_cli.jar` 7.0.3 + `sha256sum -c` 驗證（不符即 build 失敗＝fail-closed）；鎖檔 `validator.lock.json`（version/sha256=57aa43fb…79b/size=204631233/verified）。
- **baked IG**：`ig-packages/tw.iii.ltc.tgz`（來源見 ig-packages.lock.json rev3）。
- **正向活證**：valid-patient.json（gender=female）→ **Success: 0 errors**、exit 0；載入 tw.iii.ltc#1.1.0(514)+tw.gov.mohw.twcore#1.0.0+hl7.fhir.r4.core#4.0.1。
- **負向故意違規活證**：invalid-patient.json（gender='not-a-real-code'、birthDate='not-a-date'）→ **\*FAILURE\*: 3 errors**（gender 不在 AdministrativeGender ValueSet ×2、birthDate 非日期）、exit 1。
- **sha256 完整性負向**：Dockerfile build 時 hash 不符即 fail（fail-closed，整合入 build）。
- **Lane-G 介面**：`docker run --rm -v <res>:/data/input.json:ro ltcsng-validator:7.0.3 -version 4.0.1 -ig /validator/igs/tw.iii.ltc.tgz [-profile <canonical>] /data/input.json`；退出碼 0/非0。
- 🟠 **待辦**：Codex 非作者審背景執行中（焦點：supply-chain/隔離/首跑連外 tx server/離線化）；VERDICT 待回。就緒通知控制中樞轉 Lane-G。

## 殘留 / 下一步
- 🟡 **Batch3 評估專屬「讀/查/跨租戶」直測＝低優先殘留**（控制中樞 2026-10-23 裁定不另開輪）：BB3-3 已直接活證「建/讀+跨租戶不可見」；查(search)/人員姓名英碼已由 Batch1-2 R3-2 CRUD 真 HAPI 證過（Organization search、Practitioner 王大明→假名）。租戶隔離/去敏為 type-agnostic（按 partition 非按型別、同一通用 FhirController+攔截器），評估隔離/去敏繼承自已證機制。交 p0 整合複審驗「繼承」成立否；機制已證、風險低。
- 🟢 **Batch1-2 攔截器 authz（DELETE+transaction）閉環**（§10）：r3 全 5 綠 + 陰性活證 + 突變 + Codex 通過(0C/0M)。
- 🟢 **Batch1-2 Minor-2 邊界防禦**：5/5 真 HAPI 綠（batch/絕對url/conditional DELETE/patient txn DELETE/巢狀 Bundle）、零跨租戶成效。
- 🟢 **Batch4 照護計畫真 HAPI（2026-10-24）**：BB4-3 CarePlan 綁個案(subject)建/讀+跨租戶不可見 ✅；BB4-3 CareTeam 綁團隊(contained Practitioner)建/讀+人員姓名英碼活證 ✅。涵蓋 CarePlan/CareTeam（非 Goal/Task 直測、非評估 search 直測——同 Batch3 type-agnostic 繼承裁定）。
- 🟢 **全整合 suite（Batch1-4）**：16 suites、**294 passed / 7 skipped / 0 failed**（真 HAPI REQUIRE_HAPI=1、內網）。
  - ⚠️ 自記（QF-14）：首跑 b4-careplan 1 fail 係**我誤傳 `DEID_NAME_DENYLIST=王,李,陳,林,張` 覆蓋了 jest.setup 的測試 sentinel `TEST-SEED-NAME`**→「林」變名單內→`林小華`被假名化、違反測試「名單外保留」斷言。**移除該 env 覆蓋（用測試自身 denylist）後全綠**。非 Lane-B、非洩漏、非攔截器。正確複跑指令：**不要**傳 DEID_NAME_DENYLIST。
- 🟢 **Batch1-2 Minor-2 證據缺口已補齊並全綠**（2026-10-23，Lane-B 寫測試、我網內真 HAPI 複跑）：5 類 batch／絕對 entry.request.url／conditional DELETE／patient-scope txn DELETE／巢狀 Bundle → **5/5 綠**；加 Batch3 BB3-3 巴氏評估 Observation 綁個案+跨租戶不可見 → 綠。全程零跨租戶/病人成效（紅線安全）。修途中 2 個非漏洞：[3/4] setup Observation 需 HAPI-valid 形態(code.coding+valueQuantity，Lane-B 修)、[4/5] 容許集納入 POST /fhir/Bundle 的 fail-closed 503。
- 🟢 **Gate 1 已真正關閉**（§9）：8081 移除、匿名主機 connection refused、內網 BFF 路徑未斷。
- 🟢 **integrity-lock 完成並經 Codex 複審**：8 套件真 sha256 已鎖、verified=true、conformance 裁剪閉包、ALL_MATCH 實證；Codex sha256 8/8 PASS、用詞退修已修（lockRevision 3）。
- 🔴 `tw.iii.ltc#1.1.0` 仍無公開套件（registry 404），只能本機 tarball 載入；profile 驗證載入實測待 load-ig 流程完成。
- 🟢 HAPI/Postgres/Redis 可啟動、/metadata 200 已實證（見 §1-2）。
