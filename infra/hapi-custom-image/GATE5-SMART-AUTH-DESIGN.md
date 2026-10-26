# Gate 5 — SMART on FHIR 授權設計（設計稿，先寫不切換）

> 狀態：**設計中（DESIGN）**。實作待 Codex 過目前 image + 下方「架構決策」拍板。
> 作者：Lane-I｜2026-10-23｜對齊 ADR-002（Wilson 拍板 A：改用成熟授權層）。
> 封關條件：JWT 非對稱驗簽(JWKS)+scope+租戶授權取代佔位，附「故意違規被擋」實證。

## 0. 結論先行
- hapi-fhir-jpaserver-starter **無內建** SMART/JWT 驗證（實測查證：社群明言須自訂攔截器）。
- 做法＝在 `LtcsngAuthorizationInterceptor` 以**成熟函式庫 nimbus-jose-jwt** 驗 JWT＋JWKS，再映射 SMART scope/租戶為 HAPI 授權規則。
- **缺一塊基礎設施：SMART 授權伺服器**（發 JWT＋曝 JWKS）。現 stack(HAPI/PG/Redis) 沒有 → 見 §4 架構決策（建議 Keycloak，對齊 ADR-002）。

## 1. 驗證流程（攔截器內，取代現 fail-closed 佔位）
```
請求 → 取 Authorization: Bearer <JWT>
 ├─ 無/格式錯          → AuthenticationException(401)   【故意違規測試①】
 ├─ 依 kid 取 JWKS 公鑰 → 驗 RS256/ES256 簽章
 │     └─ 簽章錯/kid 不符 → 401                         【故意違規測試②】
 ├─ 驗 claims: exp/nbf/iss/aud
 │     └─ 過期/iss 或 aud 不符 → 401                     【故意違規測試③】
 ├─ 解析 scope claim(SMART) + tenant claim
 ├─ tenant 驗證：token.tenant 必須 == 請求 partition
 │     └─ 不符 → ForbiddenOperationException(403)       【故意違規測試④ 跨租戶】
 └─ scope → IAuthRule（見 §2）→ allow/deny
```
- JWKS 公鑰**快取**（依 jwks_uri + kid，設 TTL，支援輪替：遇未知 kid 重新拉一次）。
- /metadata(CapabilityStatement) 維持免 token 放行（SMART 探測需要）。

## 2. SMART scope → HAPI 規則映射（R4）
| SMART scope | 語意 | HAPI 規則(RuleBuilder) |
|---|---|---|
| `patient/{Type}.read` | 限 launch patient 的該型別讀 | `allow().read().resourcesOfType(Type).inCompartment("Patient", patientId)` |
| `patient/*.read` | launch patient 全型別讀 | `allow().read().allResources().inCompartment("Patient", patientId)` |
| `user/{Type}.read` | 該使用者可及範圍讀 | `allow().read().resourcesOfType(Type)`（再疊租戶約束） |
| `system/*.read` | 後端服務全讀(本租戶) | `allow().read().allResources()`（租戶由 partition+§1 tenant 驗證鎖） |
| `*.write`/`.c/.u/.d` | 對應寫/建/改/刪 | `allow().write()...` 對應動作 |
| 無對應 scope | — | `denyAll()`（fail-closed 收尾） |
- 逐物件：read/vread/search/_include/history/transaction/$export 皆經規則；跨租戶一律擋（§1 tenant + HAPI partitioning 雙層）。
- patientId/tenant 來自 JWT（launch context / 自訂 claim）。

## 3. 函式庫與相依（pom 追加，仍 provided 優先）
- `com.nimbusds:nimbus-jose-jwt`（JWKS 載入、RS256/ES256 驗簽、claims）——業界成熟、Spring Security 底層亦用。
- 【推論】版本待對齊 main.war 內既有版本（避免 classpath 衝突）；build 前以 `jar tf main.war | grep nimbus` 查 image 內是否已含，有則 provided、無則需打包進 jar。

## 4. 🔴 架構決策（紅線，需控制中樞/Wilson 拍板）
Gate 5 需要**一個 SMART 授權伺服器**發 JWT＋曝 JWKS。現 stack 沒有。選項：

| 方案 | 說明 | 優 | 缺 | 對齊度 |
|---|---|---|---|---|
| **A. Keycloak 容器(建議)** | 加 Keycloak 進 compose 當 OIDC/SMART 授權伺服器 | 成熟、標準 OIDC、JWKS 現成、社群 SMART 範例多 | 多一個容器、要配 realm/client/mapper | ✅**對齊 ADR-002「成熟授權層」** |
| B. BFF(NestJS) 自充發證 | 現有 BFF 內嵌 OIDC provider | 少一容器 | 自刻發證=回到被降級的手刻授權、風險高 | ✗ 與 ADR-002 相悖 |
| C. 其他輕量 OIDC | 如 node-oidc-provider | 輕 | 仍需維運、SMART 支援要自補 | △ |

**建議：方案 A（Keycloak）**，理由：ADR-002 已拍「改用成熟授權層」，Keycloak 是標準 OIDC、JWKS/scope 現成，攔截器只需信任其 issuer+jwks_uri。此為新增 infra 容器(L 級)，須先拍板。

## 5. 故意違規被擋測試矩陣（封關實證，QF-08）
| # | 情境 | 期望 | 證據形態 |
|---|---|---|---|
| ① | 無 token 讀 Patient | 401 | 指令+HTTP 401+OperationOutcome |
| ② | 壞簽章/竄改 token | 401 | 同上 |
| ③ | 過期/錯 aud/錯 iss | 401 | 同上 |
| ④ | A 租戶 token 讀 B 資源 | 403 | 同上，且 B 資料 0 外洩 |
| ⑤ | patient/X.read 讀 patient Y | 403 | compartment 擋 |
| ⑥ | 合法 token 讀自己 | 200 | 陽性對照 |

## 6. 可先做 vs 卡決策
- **可先做（不卡、不切換）**：攔截器 JWT 驗證骨架（issuer/jwks_uri/aud 設為可組態）、scope→rule 映射碼、單元測試（用自簽測試金鑰模擬 JWKS）。
- **卡 §4 決策**：真 issuer/jwks_uri 值、Keycloak realm/client/scope mapper 配置、端到端故意違規實證（需真授權伺服器）。
- **切換**：等 Codex 過 + Gate5 實作完 + 非作者複審 + Lane-B 窗口，三件一起（含移除 8081＝Gate1 真關閉）。
- **後續狀態**：§1-5 已於切換窗口實作並通過（見 VERIFY.md §8/§10；Keycloak 落地、六矩陣綠、Codex 通過）。§7 為 Wilson 2026-10-24 裁示 A 的 patient-scope compartment **硬化**新工。

---

## 7. patient-scope compartment 伺服器層硬化（Wilson 裁示 A，2026-10-24，Lane-I 主建）
> 目標：§2 的 `inCompartment("Patient",X)` 之上，補 server 層深掃，擋 p0b 在 BFF 層找到的繞過向量——patient-scope token 只能讀/寫**自己** Patient compartment，不得藉多參照/contained/型別外殼繞過。server 層自足（ADR-002），不只靠 BFF。狀態：設計方向；向量專屬欄位待 p0b 契約+payload 對齊。

### 7.1 規則矩陣（scope × 型別 × 操作）
| scope | 操作 | 型別 | 判定 |
|---|---|---|---|
| patient/R.read(r/s) | read/search | R 屬 Patient compartment | ALLOW，限 `inCompartment(Patient/launch)` |
| patient/R.write(c/u) | create/update | R 屬 Patient compartment | ALLOW，限 compartment |
| patient/* | delete | 任意 | **DENY**（patient 永不刪，硬約束，已實作） |
| patient/R.* | 任意 | R 不屬 Patient compartment（Organization/Subscription/OO/Group 容器） | **DENY**（無連結→不授權→denyAll） |
| patient-level | $export | — | **DENY**（INSUFFICIENT-SCOPE，已實作） |

### 7.2 繞過向量 × server 防禦（初判；待 p0b 逐條 payload）
| 向量 | HAPI 原生 compartment 足夠？ | 補強 |
|---|---|---|
| 陣列/多 subject（參照 X 又參照 Y） | ⚠️ 任一連結命中 X 即屬 X→資源仍含 Y 參照→洩漏 | 深掃 hook：所有 Patient-compartment 連結參照**須全＝launch**，否則拒 |
| contained 夾他病人 | ⚠️ 頂層在 X、contained 隨車 | 深掃 hook 遞迴掃 contained 的 Patient 參照/身分 |
| OperationOutcome 外殼 | ✅ 不屬 compartment→denyAll | 驗證不因外殼繞型別判定 |
| Subscription | ✅ 不屬 compartment→denyAll | 驗證 patient-scope 讀/建 Subscription→DENY |
| 誘餌 Group | ⚠️ Group 含多病人成員 | patient-scope 讀 Group→DENY；$export 已擋 |

**核心補強＝自訂 compartment 深掃**：patient-scope 的 read(`STORAGE_PRESHOW_RESOURCES`)+write(`STORAGE_PRESTORAGE_*`) pointcut，深掃資源本體+contained 全部 Patient 參照，非 launch patient 即 `ForbiddenOperationException`。HAPI 原生 `inCompartment`＝第一層（型別/單連結），深掃＝第二層（多參照/contained 嚴格單一病人）。

### 7.3 測試（自簽 JWT + mock，比照 InterceptorRuleExecutionTest 不起容器）
逐向量 → DENY（故意違規被擋）+ 正常自身 → ALLOW（陰性對照）+ 突變（移除深掃 hook→對應測試轉紅）。覆蓋：陣列 subject、contained 他病人、OO 外殼、Subscription、誘餌 Group、正常自身。

### 7.4 契約（p0b 2026-10-24 交付，實測 backend 源碼；完整檔 side-session-notes/…/laneB-patient-scope-contract.md）
- **claims**：`patient`＝**裸邏輯 id**（`pat-A1`，非 `Patient/pat-A1`）→ 建 compartment 組 `Patient/pat-A1`；`tenant`(或 `ltcs_tenant`)＝`tenant-A/B`；`scope` SMART v2，含任一 `patient/*` 即綁 launch。patient id 字元集 `[A-Za-z0-9.-]{1,64}`。
- **三層防禦**：① HAPI 原生 `inCompartment("Patient",launch)`（既有 SmartScopeMapper，擋多數 V1-V6/V10：非成員即 deny）② **深掃 guard**（本次新增，擋 BFF+HAPI 原生有縫者）③ SearchNarrowingInterceptor（V9 搜尋條件窄化到 compartment，runtime）。
- **server 須補的真缺口（BFF 擋不住）**：
  - **V7 Bundle `entry.response.outcome`**：他病人主體藏 response.outcome 槽 → 深掃須遞迴 entry.resource **與** entry.response.outcome。
  - **V8 Bundle 外層 subject/references** → 深掃須掃 Bundle 本身 + 外層。
  - **V9 Subscription.criteria="Patient?_id=pat-OTHER"** → SearchNarrowing / criteria 綁 compartment。
- **深掃語義**：遞迴蒐集資源本體+contained+Bundle(entry.resource/entry.response.outcome/root) 的**所有 Patient 參照**，任一 ≠ `Patient/launch` → 403 CROSS_PATIENT(LTCS-AUTHZ-014)；主體存在卻無法綁 literal 本人(logical/urn 哨兵) → fail-closed 403。
- **反向不得誤殺（須 ACCEPT）**：subject=Patient/launch 單一、Appointment participant.actor=launch(無頂層 subject)、contained 內 subject=本人、OperationOutcome 純錯誤無病人連結。
- **錯誤碼對齊**：CROSS_PATIENT=LTCS-AUTHZ-014、UNBOUNDED=015、CROSS_TENANT=011、MISSING_TENANT=007、MISSING_PATIENT_CONTEXT=008。

### 7.6 實作 + runtime E2E 活證（2026-10-24，真 HAPI + Keycloak patient-scope token）
- **接線**：guard 以 `PatientCompartmentGuard` + 3 個 @Hook 接入 `LtcsngAuthorizationInterceptor`：讀 `STORAGE_PRESHOW_RESOURCES`、寫 `STORAGE_PRESTORAGE_RESOURCE_CREATED/UPDATED`；buildRuleList 將 patient-scope 的 launch patient 存入 userData 供 hook 取。
- **單元**：48 tests（含 PatientCompartmentGuardTest 11：V7 Bundle response.outcome / V9 criteria / V10 dot-segment / logical 擋 + 4 反向不誤殺），全綠、無回歸。
- **runtime E2E**（Keycloak 測試 client `ltcsng-patient-test`：smart_scope=patient/*.*、patient=pat-A1、tenant=tenant-A、aud=ltcsng-fhir；直打 HAPI /tenant-A）：
  | 案例 | 層 | 期望 | 實測 |
  |---|---|---|---|
  | 反向 Obs subject=本人(pat-A1) 建 | rule+guard 放行 | 2xx | **201** ✓ |
  | 反向 讀自己 Patient/pat-A1 | — | 200 | **200** ✓ |
  | 反向 讀自己 clean Obs | — | 200 | **200** ✓ |
  | foreign subject=pat-OTHER 建 | rule 層(非本人 compartment) | 403 | **403** ✓ |
  | G1 本人 subject + performer=pat-OTHER 建 | **guard 層** | 403 | **403** ✓ |
  | G2 本人 subject + contained 參照 pat-OTHER 建 | **guard 層** | 403 | **403** ✓ |
  | V10 dot-segment performer=Patient/pat-A1/../pat-OTHER 建 | **guard 層** | 403 | **403** ✓ |
  | 讀出洩漏：user 種 Obs(本人 subject+performer=pat-OTHER)→patient 讀 | **guard 層 STORAGE_PRESHOW** | 403 | **403** ✓ |
- **關鍵**：G1/G2/V10/讀出洩漏＝HAPI 原生 `inCompartment` 會放行（subject=本人＝成員）、**深掃 guard 補擋 foreign performer/contained/讀出**＝「手刻擋不住、server 層擋得住」。反向本人存取全不誤殺。V7 Bundle response.outcome / V8 Bundle 外層 / V9 criteria 由單元測試覆蓋（patient-scope 難於 runtime 發交易 Bundle，列單元層證＋V9 Subscription runtime 亦 403）。
- 殘留：pat-A1 須先存在（HAPI referential integrity；種子後反向 201）——屬測試前置、非 guard 問題。

### 7.7 Codex 非作者複審判定（2026-10-24）＝退修（讀出路徑覆蓋不完整）
- **已確認可靠**：`buildRuleList→userData` 的 launch patient 時序對 create/update/read/search/history 成立（規則建立於 `SERVER_INCOMING_REQUEST_PRE_HANDLED` 先於 storage）；寫入路徑（STORAGE_PRESTORAGE create/update）深掃穩固；runtime E2E 8 案例綠（§7.6）。
- 🔴 **Major（須修）**：讀出深掃僅靠 `STORAGE_PRESHOW_RESOURCES`，但官方文件明載「**快取可能使此 pointcut 不被觸發**」，且 `RequestDetails` 在某些搜尋情境可為 null → **search/_include/history 的讀出深掃不保證**，存在繞過 guard 的讀出洩漏縫（read-by-id E2E 已擋，但 search 面未保證）。
- **修法（retouch）**：新增 **`SERVER_OUTGOING_RESPONSE`（或 OUTGOING_RESPONSE）後備 hook**，對最終回應（含 search Bundle 的每個 entry）統一深掃；處理 RequestDetails 可能為 null 的情境（fail-closed）。再以 **search/_include E2E**（user 種 leak→patient search 應 0 洩漏）補證。
- 狀態：寫入路徑 + read-by-id ✅；search/_include 讀出路徑 retouch 中 → 全綠後 Codex 複審。

### 7.8 搜尋路徑補強：SearchNarrowingInterceptor（2026-10-24，解 Codex 退修的讀出/搜尋縫）
- **問題**：HAPI AuthorizationInterceptor 的 compartment 讀規則，對「搜尋」若未窄化到 compartment 會整個 denyAll → **本人搜尋亦被誤殺**（實測 `Observation?_id=<本人乾淨>`→403 rule denyAll）。
- **修法**：新增 `LtcsngSearchNarrowingInterceptor extends SearchNarrowingInterceptor`，patient-scope 請求窄化到 `Patient/<launch>` compartment（user/system 不窄化）；compose `custom-interceptor-classes` 逗號加入第二攔截器。＋既有 outgoing-response guard 作殘餘深掃。
- **runtime E2E（SearchNarrowing 上線後，真 HAPI + patient token）**：
  | 案例 | 期望 | 實測 |
  |---|---|---|
  | 反向 scoped 搜尋（本人乾淨 Obs `_id=`）| 200 不誤殺 | **200** ✓ |
  | 反向 本人 Patient 搜尋（`_id=pat-A1`）| 200 | **200** ✓ |
  | 跨病人搜尋（`subject=Patient/pat-OTHER`）| 擋/0洩漏 | **403、body 無 pat-OTHER 資料** ✓ |
  | 廣搜本人（bundle 含持久 leak：本人 subject+他病人 performer）| guard 擋 | **403**（outgoing guard 擋 bundle 內 foreign）✓ |
- **三層合計覆蓋（讀/寫/搜尋全綠）**：
  - 反向不誤殺：寫 201／read-by-id 200／scoped 搜尋 200／Patient 搜尋 200。
  - 跨病人擋：寫-foreign 403（rule/guard）／read-by-id-leak 403（guard PRESHOW）／跨病人搜尋 403 0洩漏（narrowing+guard）／廣搜含 foreign 403（outgoing guard）。
  - 三層＝① SmartScopeMapper inCompartment 規則 ② PatientCompartmentGuard 深掃（PRESHOW+PRESTORAGE+OUTGOING_RESPONSE）③ SearchNarrowingInterceptor 搜尋窄化。
- 48 單元綠。待 Codex 複審（SearchNarrowing + 全路徑）。

### 7.9 R2 退修修正：禁用反向鏈/過濾推論搜尋（Codex Major `_has` 洩漏，2026-10-24）
- **Codex R2 Major**：`_has` 反向鏈（HAPI #8446）——compartment 只窄主型別、不約束 `_has` 中間資源 → `GET /Patient?_has:Observation:performer:subject=Patient/pat-OTHER` 以「匹配→有本人 Patient／不匹配→空」洩漏跨病人布林；chained/`_filter`/`:not` 同類資料相依推論。
- **修法**：`LtcsngSearchNarrowingInterceptor` 加 `@Hook(SERVER_INCOMING_REQUEST_POST_PROCESSED)`，patient-scope 請求若參數含 `_has`/`_filter`/chained(`.`)/`:not`/`:above`/`:below` → **403 LTCS-AUTHZ-016**（fail-closed，防推論；patient-scope 不需這類進階搜尋）。
- **runtime E2E（真 HAPI + patient token）**：
  | 案例 | 期望 | 實測 |
  |---|---|---|
  | `_has` 反向鏈（簡單）| 403 | **403** ✓ |
  | `_has` 巢狀 | 403 | **403** ✓ |
  | `_filter`（編碼）| 403 | **403** ✓ |
  | chained `subject.name` | 403 | **403** ✓ |
  | 正常 scoped 本人搜尋（`_id` 乾淨）| 200 不誤殺 | **200** ✓ |
  | 正常本人 Patient 搜尋 | 200 | **200** ✓ |
- 48 單元綠。待 Codex R3 複審確認 `_has` 洩漏閉 + 無新誤殺。
- **攔截訊息實證（故意違規→403＋穩定碼，供控制者嚴審）**：
  - 寫入 guard（本人 subject+performer=他病人）→ `LTCS-AUTHZ-014 CROSS_PATIENT: 非 launch 病人參照 [Patient/pat-OTHER]`（HTTP 403）
  - `_has` 反向鏈 → `LTCS-AUTHZ-016 patient-scope 禁用反向鏈/過濾/鏈式搜尋參數(防跨病人資訊推論): _has:Observation:performer:subject`（403）
  - 讀出 leak（read-by-id）→ `LTCS-AUTHZ-014 CROSS_PATIENT: 非 launch 病人參照 [Patient/pat-OTHER]`（403，guard STORAGE_PRESHOW）
  - 跨病人搜尋（subject=他病人）→ `HAPI-2026: Value not permitted for parameter subject`（403，SearchNarrowing 窄化拒衝突主體）

### 7.10 Codex R3 判定＝REQUEST CHANGES（跨病人推論面殘留；QF-20 三輪停損）
- **VERDICT**：Critical 0／Major 3／Minor 2。R2 `_has` 封鎖精準、無標準參數誤殺，但「跨病人零推論」未閉。
- **Major（同類：資料相依回應推論側信道，patient-scope）**：
  - M1 `_revinclude`（如 `Patient?_id=本人&_revinclude=Observation:performer`）：match→403／no-match→200 推論他病人關聯存在。
  - M2 `_count=0`／`_summary=count`：只回 `Bundle.total`、無 entry → outgoing guard 無資源可掃 → `total=1/0` 直接洩漏存在性。
  - M3 history/vread：`_history?_since` 時序推論；刪除版 history entry 無 resource body（兩掃描 hook 均檢查不到）；vread 403-vs-404 enumeration。（`$everything` 現 denyAll 安全。）
- **Minor**：m1 無 SearchNarrowing 專屬單元測試（僅 runtime E2E）；m2 混合 patient+user scope 一律當 patient-scope 擋進階搜尋（安全保守，待確認產品預期）。
- **已閉（R1/R2 實證）**：寫入/read-by-id/一般搜尋 compartment、`_has`/`_filter`/chained 推論、反向不誤殺。
- **狀態（QF-20：L 級最多三輪、第三輪未解即停回報）**：patient-compartment 已歷 R1(outgoing+narrowing)、R2(`_has` 禁用)、R3(仍餘推論側信道)=**三輪**。**停止自動修復迴圈、升報控制中樞/Wilson 決策**：
  - 選項 A（建議）：**擴同型語法封鎖**——patient-scope 再禁用 `_revinclude`/`_include`、`_count=0`/`_summary=count`、`_history`（型別/實例），vread 403/404 統一化；fail-closed（patient-scope 不需這些）。屬同一 LTCS-AUTHZ-016 模式延伸。
  - 選項 B：接受為 **P0 文件化殘留**（資訊推論側信道、非直接資料洩漏；BFF 層另有 defense-in-depth），上線前或敏感資料前封。
  - 選項 C：改以 HAPI reverse-chain/consent 授權更完整機制（較重）。
- 註：M1-M3 皆**資訊存在性推論**（非直接讀到他病人資源內容——內容面由 compartment+guard 已擋）。

### 7.11 R3 修正：M1-M3 推論側信道封鎖（裁示 C，SearchNarrowing 成熟層 + fail-closed 補擋，2026-10-24）
- **裁示 C**：HAPI 官方 SearchNarrowingInterceptor（既有，窄化到 Patient compartment）為主機制；對 narrowing 無法 scope 的推論向量 fail-closed 補擋（同 LTCS-AUTHZ-016，非手刻打地鼠——成熟層＋存在性側信道收斂）。
- **修法**（LtcsngSearchNarrowingInterceptor.rejectInferenceSearchParams 擴充）：patient-scope 再禁用 `_include`/`_revinclude`（M1）、`_summary=count`/`_count=0`（M2，只回 total 繞過深掃）、history 操作 HISTORY_TYPE/INSTANCE/SYSTEM（M3）→ 403。
- **單元**：新增 `LtcsngSearchNarrowingInterceptorTest` **17 項**（Codex Minor m1 補齊：_has/_filter/chained/:not/_include/_revinclude/_summary=count/_count=0/history + 反向不誤殺 + user-scope 不擋 + 窄化 null/非 null）；全模組 **65 單元綠**。
- **runtime E2E deny-proof（真 HAPI + patient token，故意違規→403＋攔截訊息）**：
  | 向量 | HTTP | 攔截訊息 |
  |---|---|---|
  | M1 `_revinclude` | 403 | `LTCS-AUTHZ-016 …禁用推論型搜尋參數…: _revinclude` |
  | M1 `_include` | 403 | 同上 `: _include` |
  | M2 `_summary=count` | 403 | 同上 `: _summary` |
  | M2 `_count=0` | 403 | 同上 `: _count` |
  | M3 type/instance history | 403 | `LTCS-AUTHZ-016 …禁用 history 操作…: HISTORY_TYPE` |
  | 反向 正常 scoped 搜尋 / `_count=50` | 200 | 不誤殺 ✓ |
- **殘留**：vread 版本 403-vs-404 enumeration 未統一（需知資源 id、低嚴重度；列 P0 殘留，敏感資料前評估）。
- 待 Codex R4 複審確認 M1-M3 閉 + 無新推論面/誤殺。

### 7.12 Codex R4 判定＝退修（Critical 0／Major 4／Minor 3；超 QF-20 三輪停損）
- R4 確認：核心內容外洩面已閉（寫/讀/搜尋 compartment、`_has`/`_filter`/chained/`_include`/`_revinclude`/count-only/type+instance history→403、反向不誤殺）；但「跨病人零推論」仍餘 3 具體向量：
  - **vread**：僅擋 HISTORY_*、未擋 `RestOperationTypeEnum.VREAD` → 403-vs-404 enumeration。
  - **`_count=00`**：值比對 "0" 可被 `_count=00`（字串非 "0"）繞過 → 應整數語義 parse==0。
  - **Bundle batch/transaction `entry.request.url`**：hook 只看外層 getParameters、entry URL 不在內 → 需於 `SERVER_INCOMING_REQUEST_PRE_HANDLED` 掃每個可執行 entry URL 套同規則。
  - Minor 3：測試覆蓋（vread/Bundle-entry/`_count=00` 無單元）等。
- **狀態**：patient-compartment Codex R1→R2→R3→R4 **四輪**（超 QF-20 L 級 3 輪上限）。**停自動修復迴圈、升報控制中樞/Wilson**：
  - 核心資料防護（A 看不到 B 臨床資料）＝**已閉、Codex 歷輪採信**。
  - 殘餘＝**資訊存在性推論側信道**（vread/`_count=00`/Bundle-entry-URL）——非直接內容洩漏。
  - 選項：A 最終一致性收尾（擋 VREAD + 整數 parse `_count` + Bundle-entry-URL 掃描；3 項具體可閉）→ 再 Codex 複審；B 接受為 P0 文件化殘留（內容已閉+BFF defense-in-depth，敏感資料/上線前封）；C 其他。

### 7.13 R4 bounded 收尾：vread／`_count=00`／Bundle-entry（裁示 A-bounded，2026-10-24）
- **修法**（LtcsngSearchNarrowingInterceptor）：① vread→op-reject 加 `RestOperationTypeEnum.VREAD`；② `_count` 改整數語義 `anyZeroInt`（擋 "0"/"00"/"000"、非數字 fail-closed）；③ 新增 `@Hook(SERVER_INCOMING_REQUEST_PRE_HANDLED)` 掃 Bundle entry.request.url（_history + 推論參數）；抽共用 `isInferenceParam`（外層+Bundle 共用）。
- **單元**：SearchNarrowing 測擴至 24（+vread/`_count=00`/`_count=x`/Bundle-entry history/has/count0/正常）；全模組 **72 綠**。
- **runtime E2E deny-proof（真 HAPI + patient token）**：
  | 向量 | 結果 |
  |---|---|
  | vread（`/_history/1`）| **403** `LTCS-AUTHZ-016 …history/vread…` |
  | `_count=00`（前導零）| **403** |
  | `_count=x`（非數字 fail-closed）| **403** |
  | Bundle entry `_has` | **403**（outer） |
  | Bundle entry `_history` | entry.response **403 Forbidden + OperationOutcome（無 history 資料）**；outer 200 僅 transaction-response 包裝＝**無洩漏**（per-entry sub-request 被 op-reject 擋）|
  | 反向 正常 scoped 搜尋／`_count=50`／合法本人 transaction | **200** 不誤殺 |
- **結論**：3 具名向量 R4 全**無洩漏**（entry 層 403）。cosmetic：Bundle `_history` 以 entry-403 呈現（非 outer-403），安全。
- **Codex R5 bounded VERDICT＝RETRY（Critical 0／Major 2／Minor 0；無 NEW VECTOR）**：
  - ✅ vread 閉合（真 HAPI 一致 403、fail-closed UX 採受）；✅ `_count` 閉合（00/非數字/0.0→403、50→200）。
  - 🔴 **Bundle-entry 未閉（第 3 項、具名範圍內）**：真 HAPI `Patient/{id}/_history` 實為 outer 200／entry 200（被 SearchNarrowing 窄化成自己 Patient searchset；非先前觀察的 entry 403——先前測的 id 情境不同）；且我 `url.contains("_history")` **子字串過寬→誤殺** `Patient?name=_history`（命中參數值非路徑段）。
  - 無 NEW VECTOR → 不觸發走 B；屬 3 具名內的 RETRY。
### 7.14 Bundle-entry 收尾（2026-10-25，R5 RETRY 第 3 項）
- **`_history` 改路徑段精確判定**（取 `?` 前路徑、分段比對 `_history`，非子字串）→ 解 `Patient?name=_history` 誤殺（實測該 entry 不再觸 LTCS-AUTHZ-016；其 HAPI-0333 denyAll 為 compartment 對 Patient name-search 的既有行為、非本 hook）。73 單元綠（+`name=_history` 不誤殺測）。
- **真 HAPI E2E（Bundle entry，patient=pat-A1）**：
  - `Patient/pat-A1 /pat-OTHER /pat-NOEXIST 的 _history` 三案 → **全 outer 200／entry 200、回傳內容只含 pat-A1 自己（含 pat-OTHER:0、inner Patient id=pat-A1）**＝SearchNarrowing 窄化成本人 compartment：**零跨病人資料、三案一致＝零枚舉**。
  - Bundle entry `_has` → outer 403（擋）。
- **結論**：Bundle-entry item-3 **安全閉合**——或被擋（_has），或被窄化成本人（history：查他人得自己、無枚舉無跨病人資料）。無 NEW VECTOR。
- 核心內容防護（R1-R2 寫/讀/搜尋 + vread + `_count`）＋推論面（R2 `_has`/`_filter`/chained + R3 `_include`/`_revinclude`/count-only/history + R4 vread/`_count=00`/Bundle-entry）全閉。待 **一次** Codex 最終複審（新 cadence）。

### 7.5 Docker 相依
runtime build（自建 image 含深掃 hook）+ E2E 需 Docker；現 daemon 當機恢復中，**stack 恢復為最高優先**，之後才 interceptor runtime build。設計+Java skeleton+單元測試（不起容器）現在並行。

### 7.15 最終複審 Major 修正（2026-10-25，裁 A bounded 一輪）
控制中樞最終 Codex 複審 REQUEST CHANGES＋2 具名 Major（非推論道、是 guard 自身內容防護缺陷）；Wilson 裁 A，授權一輪只修這 2 項。目標檔＝`PatientCompartmentGuard.java`＋其測試（單寫者＝Lane-I）。
- **Major①（403 訊息洩漏 foreign id）已閉**：`assertSinglePatient` 兩個 `ForbiddenOperationException` 不再回填 foreign/unbindable 集合，改泛化固定訊息（僅保留 `LTCS-AUTHZ-014/015` error code）。
- **Major②（3 種合法 Patient 表示法 fail-open）已閉**：
  - (a) 絕對 URL `.../Patient/{id}`（無 type）：`isPatientTyped` 區段比對 `(?i).*/Patient/[^/].*`（不誤判 `/PatientHistory/`）→ unbindable fail-closed。
  - (b) 無 type 有 identifier（型別不明 logical）：`classify` 新增 `else if (!hasType && hasIdentifier)` → unbindable fail-closed。
  - (c) contained / Bundle-embedded **Patient 本體**：迴圈新增 embedded(r≠root) Patient 身分檢查，idPart 去 `#` 前綴（實測 HAPI contained `getIdPart()="#pat-A1"`）後與 launch 精確比對，≠launch→foreign。#fragment 夾帶他病人人口學因此被擋。
- **作者自測（真 HAPI parser `FhirContext.forR4`，maven docker `mvn -o -B test`）**：**79 綠 0 fail BUILD SUCCESS**；PatientCompartmentGuardTest 17（原 11＋新 6）含故意違規被擋：絕對URL他病人→403、無type identifier→403、contained他病人人口學→403、Bundle夾帶他病人Patient→403，且 `!msg.contains("pat-OTHER")` 證訊息不洩漏 id；反向 contained 本人(id=launch)→放行。
- **非作者 Codex 複審 VERDICT＝APPROVE（bounded）— Critical 0／Major 0／Minor 2／NEW VECTOR 0**（逐行核對＋SHA-256 綁定靜態驗證 exit 0；Codex 本輪未親跑 runtime＝Docker/WSL/Java 環境權限擋，採用作者 runtime 綠＋既有 Surefire 17/17）。
  - Minor-1：`foreign.add(norm)`(line 91)、`Subscription.criteria`(line 148) 仍於**記憶體集合**存原值，但不進入例外/日誌/回應＝不對外洩漏、不重開 Major①（驗證債務，可下輪統一改固定標籤）。
  - Minor-2：保守 fail-closed 誤殺面（無 type 的非 Patient identifier-only 參照、contained Patient 非 id=launch 含 POST 無 id 新建本人）＝安全>容錯取捨，client 以明確 type／本人 id 規避。
- **結論**：**方案A（HAPI server 層 patient compartment）內容防護＋推論側信道全閉、2 具名 Major 收尾完成**。殘留＝2 Minor（驗證債務，非洩漏）＋總體 final gate 前於可執行環境再獨立重跑 Maven。
