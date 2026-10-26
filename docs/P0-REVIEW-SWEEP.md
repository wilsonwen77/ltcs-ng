# P0-REVIEW-SWEEP — 非作者獨立複審（QF-06 獨立體檢）

> 審查者：ltcs-ng 施工手 session（Opus，**非這些檔的作者** → 符合 QF-06 非作者審）
> 日期：2026-10-23 台北 ｜ 模式：唯讀，**未改任何碼**
> 範圍：控制中樞指派的 4 個 P0 核心面（授權攔截器 / 去敏 / 可靠性對帳 / dev-token）
> 方法：逐行人工閱讀 + 關聯 config 與測試交叉驗證（【實測】＝讀碼所見；【推論】＝未實跑的可利用性推演）
> 聚焦：跨租戶提權、去敏漏名、fail-open、過寬 regex、假綠測試

---

## 總判定

| 檔 | VERDICT | Critical | Major | Minor |
|---|---|---|---|---|
| LtcsngAuthorizationInterceptor.java + SmartScopeMapper.java | 🟠 退修 | 0 | 1 (M-1) | 0 |
| configuration.ts（smart 預設，被上面牽連） | 🔴 退修 | 1 (C-1) | 1 (M-2) | 0 |
| dev-token.controller.ts | 🟢 通過(帶殘留) | 0 | 1 (M-3) | 1 |
| deidentification.service.ts | 🟢 通過(帶殘留) | 0 | 0 | 2 (m-4,m-5) |
| reconcileToStore.ts | 🟢 通過(帶殘留) | 0 | 1 (M-6) | 0 |

**頭條風險鏈【推論】**：dev-token 可鑄任意 scope（含 `system/*.*`）＋ smart 預設 HS256＋repo 內硬編 secret（可偽造）＋ system scope 在授權層跨租戶且授到 allResources 讀寫 ＝ **只要任一「非 production 標記但可達」環境被打到、或正式環境忘了覆蓋 secret，就有跨租戶主金鑰路徑**。三者單獨都有緩解，合起來是 P0 收尾前最該釘死的一條。

---

## C-1【Critical｜configuration.ts:55-60】可偽造 token、正式環境無 secret 守門

【實測】`smart.alg` 預設 `HS256`（對稱）、`smart.secret` 預設硬編 repo 內值 `'poc-dev-secret-change-me-32bytes-min'`。deid 有「啟用卻缺名單/salt→拒啟動」的 fail-closed；**smart secret 卻沒有任何「正式環境禁用預設 secret / 禁對稱」的啟動守門**。
【推論】若 prod/staging 啟動時沒覆蓋 `SMART_JWT_SECRET`，任何拿得到 repo 的人都能用這個公開 secret 以 HS256 偽造「任意 tenant / 任意 scope（含 `system/*.*`）/ 任意 patient」的合法 token，於 BFF 層過關。
- 緩解現況：Java 攔截器只收 RS256+JWKS，HAPI 層會擋掉 HS256 偽造 token；但 BFF（NestJS）自己簽/驗 HS256，偽造對 BFF 有效。實際可達資料與否取決於 BFF→HAPI 的呼叫路徑（需確認）。
- **建議修**：加正式環境 fail-closed 守門——`NODE_ENV==='production'` 且（secret===預設 或 alg 為對稱）→ 拒絕啟動；端到端改 RS256。

## M-2【Major｜configuration.ts:59】audience 預設指向「別的系統」(8080)

【實測】`smart.audience` 預設 `http://localhost:8080/fhir`，而 config 自己註解（:49-51）警告 8080 是 Wilson 的 member-local 會員系統、我方 HAPI 在 8081。鑄出的 token aud 與 Java validator 期望 aud 都應是「我方 resource server」。
【推論】預設 aud 指向 8080 ＝ 文件自承的「Lane-I 地雷」；最好的情況是 auth 直接壞掉，最壞是我方 token 看起來對 8080 系統有效。
- **建議修**：audience 預設改為我方 resource server 識別碼（勿用 8080）。

## M-1【Major｜SmartScopeMapper.java:45-87 / Interceptor.java:83-91】system scope 授權過寬（跨租戶 allResources 讀寫，非僅 operation）

【實測】攔截器 line 86 `!systemScope &&`：只要 token 帶 `system/...` scope，**每租戶檢查被整段跳過**。再看 `map()`：system scope 不但在迴圈後加了 `operation().withAnyName().onServer()/onAnyType()`（:84-87，註解聲稱「system＝operations」），**同一個 `system/*.read` 在迴圈內還是會走 `applyRule` 產生 `allow read allResources withAnyId`（:74-79）**——因為迴圈對 system ctx 沒有 `continue`，只有 patient ctx 有 launch-patient 窄化，system/user 都落到 `withAnyId()`。
【推論】效果：一個 `system/*.*` token 可藉由改 URL 租戶路徑，對**任一租戶 partition 的任一資源讀寫**，隔離完全外包給「BFF ＋ 呼叫情境」，伺服器層無任何「此 token 確為後端服務」的佐證。測試 `systemScope_bypassesTenantCheck`（InterceptorTest:78）只斷言「不丟 403」——**祝福了繞過、卻沒約束它只能做 operation**（非假綠，但把過寬行為當正解固化）。
- **建議修**：`map()` 迴圈內 `if (ctx.equals("system")) { systemScope=true; continue; }`，令 system 只授 operation、不授 allResources 讀寫；或 Wilson 明確簽核「system token 僅限基礎設施、永不經 user 流程鑄發」。這條與 Gate#6 Bulk Data（`$export` 經 system scope 可能跨租戶全匯出）直接相關。
- 正面：未設授權伺服器→fail-closed 只放 metadata ✓；匿名 metadata 窄放行不過寬 ✓；RS256-only＋aud/exp 必填 ✓；tenant 檢查對 null/blank fail-closed ✓。

## M-3【Major｜dev-token.controller.ts:32-53】非 prod 環境可無限制鑄任意 scope

【實測】prod 硬否決（:27 `env==='production'`→404，flag 不可覆蓋）✓；NODE_ENV unset→落到 `enabled=false`→404（fail-closed）✓。但一旦 `development/test` 或 `DEV_TOKEN_ENABLED==='true'`，端點**鑄任意 tenant/scope/patient/role，含 `system/*.*`**。
【推論】可達的 staging/preview（NODE_ENV≠'production'）＝任何人可鑄跨租戶主金鑰 token，與 C-1/M-1 串成完整鏈。
- **建議修**：綁 loopback/allowlist；dev-token 禁發 `system/*`；或以「不可與對外曝露並存」的顯式 opt-in 保護。
- Minor：dev-token 用 HS256 簽、Java validator 只收 RS256 → 請確認實際驗 token 的路徑（BFF 自驗 vs HAPI 驗），避免誤以為 HAPI 會驗這些 dev token。

## deidentification.service.ts — 🟢 通過（帶殘留）

【實測】`deid.enabled` 預設 true（`DEID_ENABLED!=='false'`）；啟用＋空名單/空 salt → 建構子丟錯、app 拒啟（fail-closed）✓，去敏不會被靜默關掉。HumanName 結構化整棵保留（設計）；自由文字人名→HMAC keyed 假名（不可逆）✓；PII regex（台灣身分證/手機/市話/email）形狀合理、無災難性回溯 ✓；`name` 為「字串」時仍抹（杜絕藏值繞過）✓；冪等 ✓。
- **m-4【Minor｜:76-80】** 人名比對是 `includes`＋`split/join`，**大小寫/空白精確比對**：deny-list 名字在自由文字中換大小寫或加空白即漏（CJK 低風險、拉丁名實際會漏）。建議：拉丁名做大小寫正規化/不分大小寫比對。
- **m-5【Minor｜:88-110】** `walk()` 無環/深度守門：精心構造的循環物件→堆疊溢位（DoS）。對 JSON 解析後的 FHIR 低風險。建議：加深度上限或 seen-set。
- 殘留（已自承）：不在 deny-list 的未知第三方人名需 NLP NER，非 P0 範圍。

## reconcileToStore.ts — 🟢 通過（帶殘留）

【實測】防禦很厚且**不信任 branded 型別、runtime 全程重驗**：branded 建構子 + reconcileToStore 內再驗（Object.hasOwn complete/licenses/incidents、input.tenant===store.tenant、逐筆 null-proto 複製擊破原型污染、逐筆 tenant===store.tenant、freeze）；snapshot 先取再寫、mismatch/503 在任何 upsert 前中止；close-stale 用 pre-upsert 快照且只關 managed prefix。**未發現跨租戶洞。**
- **M-6【Major｜:126-127】** 每租戶序列化只是「呼叫端契約」註解、**本模組未強制**：同租戶並發 reconcile 可能把另一輪剛刷新的 key resolve 掉。建議：排程端保證每租戶同時僅一個 reconcile，或模組內加鎖/守門。

---

## 收尾（QF-15）

- 連接目標：上述 5 檔 + `configuration.ts`（因 smart 預設牽連 M-1/C-1 一併審）。
- 證據位置：本檔；所有結論附 file:line，可複查。
- 測試/複審：唯讀人工審，未跑測試（我在 READ_ONLY，未施工）；交叉看了 `LtcsngAuthorizationInterceptorTest.java` 判假綠。
- 殘留：C-1、M-1、M-2、M-3 為**需 Wilson/控制中樞裁示或排修**的項（尤其 system-scope 授權邊界本就是等 Wilson 的待決項之一）；M-6、m-4、m-5 可排入修補。
- 下一步：交控制中樞彙整；若要第二顆異質腦，我可用 codex exec 背景再審一輪（控制中樞原訊息有授權此選項）。
- 四色自評：🟢 reconcile/deid/dev-token 主結構通過；🟡 system-scope 授權過寬可修；🟠 smart 預設 secret/aud 假設需確認；🔴 **C-1 正式環境無 secret 守門＝可偽造 token，是本輪最高風險，未解。**

---

## 第二輪｜Codex 第二顆異質腦複審（2026-10-23，唯讀，codex-cli 0.153.4）

> 收據：`scratchpad/codex-review-out2.txt`（完整過程）；prompt：`scratchpad/codex-review-prompt.txt`。
> 聚焦控制中樞指定兩點。**Codex 與本 session 複審結論收斂**；行號依 codex 讀到的當前版（施工期間檔案再度漂移，見下）。

### Q1 — C-1 偽造鏈可達性：**真可達（需條件）** ✅ 兩家一致
- Codex 實證鏈：預設 HS256＋固定密鑰（configuration.ts:90-91）→ verify() 只驗簽章＋固定 iss/aud＋非空 client/tenant、**scope 直接採信**（smart-token.service.ts:27/59/65/70）→ **`ctx.tenant` 決定 HAPI partition 與出站憑證**（fhir.controller.ts:137/168、outbound-token.service.ts:40）。
- 可達性結論：對**已配置出站憑證的租戶（目前 tenant-A/B）跨租戶讀寫真可達**；未配置的任意 tenant 被 `no outbound client credential` 擋（outbound-token.service.ts:43）。
- 關鍵精準化（補我上輪）：**偽造只需預設密鑰、不需 dev-token 端點，連 session 都非必要**（Bearer 可直接走 guard）。→ M-3（dev-token）不在 C-1 關鍵路徑上；C-1 獨立成立。
- 這也補上我上輪「沒讀完 fhir.controller 確認 partition 來源」的最後一哩：**partition 確取自已驗（可偽造）context**。

### Q2 — M-1 ADMIN_OPS 退修正確性：**跨租戶 CRUD／$export 不可達** ✅ 兩家一致（已擋）
- Codex 實證：租戶豁免須同時「server operation＋有效 system scope＋ADMIN_OPS 白名單」（Interceptor.java:83）；其餘請求強制 token.tenant==request.partition（Interceptor.java:89/113）；`allResources().withAnyId()`（SmartScopeMapper.java:127）仍受先行租戶檢查＋HAPI partition 限制。
- **漂移事件（已核）**：施工期間 ADMIN_OPS 再退修——**現只剩 3 個 reindex 家族，破壞性 partition-management 已整組移除**（SmartScopeMapper.java:45-46）。我上輪讀到的 8 項白名單已過時；當前狀態更收斂。

### Codex 新增 Major（我上輪未抓）
- **M-7【Major｜SmartScopeMapper.java:106 / :96-99】** 任何「有效 `system/*`」scope（**連 `.read`**）即取得全域 reindex 授權 → 最小權限違反＋阻斷服務（DoS：可反覆觸發昂貴的全域 $reindex）。
- Codex 建議修：(1) 禁止 production 使用預設密鑰；(2) 把 admin operation 綁定**專用 admin scope**（而非任何 system/*）。與本 session 建議一致。

### 收斂結論
C-1 仍是本輪**範圍內最高風險 Critical**（兩家一致、真可達）；M-1 的資料越權已封住（兩家一致）；新增 M-7（system→全域 reindex）待修。異質複審達成 QF-06 非作者＋第二顆腦雙重把關。

---

## 第三輪｜最終整合複審（Batch1-2＋Batch3，2026-10-23 14:3x，唯讀非作者）

> 控制中樞指派的最終整合複審，4 點：①繼承 ②去敏鐵規全鏈 ③碼一致性 ④C-1/M-7 複驗。本節為本 session 獨立判讀；codex 第二腦同步跑（收據 scratchpad/codex-review2-out.txt）。

### ① 繼承判定：**繼承成立** ✅（本輪關鍵）
- 直接證據：[assessment-codes.ts:4](backend/src/assessment/assessment-codes.ts) 檔頭明載「評估以標準 FHIR **Observation** 承載，**共用既有 FhirController /fhir/Observation CRUD、不另建端點**」。
- 全 backend/src grep：**無 Observation/assessment 專屬 controller 或寫入路徑**；assessment-codes.ts 是純常數表、無任何 consumer import；[app.module.ts:17](backend/src/app.module.ts) 未註冊任何 AssessmentModule。
- 通用管線 type-agnostic：[fhir.controller.ts](backend/src/fhir/fhir.controller.ts) 全走 `:resourceType` 路由（create/update/delete/read/search/$export），寫入一律 `writePipeline.prepare`（去識別＋stampWriteTenant＋patient-scope）、出口一律 `enforce`；[tenant-authz.service.ts](backend/src/tenant/tenant-authz.service.ts) 的 enforce/stampWriteTenant 依 meta.security tag 逐物件、遞迴 Bundle、**無型別白名單、無 Observation 特例**。
- 結論：Observation 走 `POST/GET /fhir/Observation` 自動繼承同一租戶隔離＋去識別＋patient-scope，**無評估專屬繞過**。
- 殘留（Minor）：評估未接任何 module/controller → **寫入時無伺服器端碼/值域驗證**（Barthel 0–100、CMS 1–8 僅定義未強制）；目前只是常數表待接線。

### ② 去敏鐵規全鏈：**管線一致 ✅，但鐵規「人員姓名英文亂碼」僅部分達成（既有 M3 殘留）** 🟡
- 一致性：Batch1-2（intake）與 Batch3（Observation）**共用同一 `writePipeline.prepare`**（[write-pipeline.service.ts:20](backend/src/fhir/write-pipeline.service.ts)）→ 去識別邏輯對兩批一致，不漂移。
- 病人/家屬姓名保留 ✅（結構化 HumanName 整棵保留，[deidentification.service.ts:97](backend/src/deid/deidentification.service.ts)）。
- **人員(Practitioner)姓名英文亂碼 ✗ 未物理強制**：去識別**不分 resourceType**，對所有結構化 HumanName 一律保留——Practitioner.name 與 Patient.name 同樣被保留、**不會亂碼**；只有「自由文字裡的 deny-list 人名」才轉 HMAC 假名。此為 Wilson 裁示 A 的既有 M3 殘留（型別驅動去識別延後至升級、上線前必做），非本批新問題。
- 真名不進 URL ✅（Observation 走 `POST /fhir/Observation`、intake 走 urn:uuid、讀取走 id，姓名不入 URL）；log 未見資源本體輸出（未逐一窮舉、標【未完全驗證】）；storage：結構化姓名**依設計入庫**（合法身分儲存，隔離靠 authz）。

### ③ 碼一致性＋G ValueSet 對齊：**無硬衝突，待 G 正式對齊（已自承）** 🟡
- [assessment-codes.ts:9](backend/src/assessment/assessment-codes.ts) 自承「PoC 自訂 system，worker-g 正式 profile/ValueSet 就緒後對齊（屆時映射 LOINC/在地標準碼）」→ **尚未對齊 G 正式 ValueSet，屬已知待辦**。
- 需 G 去衝突（Minor）：intake 的 `cms-level`（照護等級、EpisodeOfCare.type）與 assessment 的 `cms-disability-level`（失能等級 1–8、Observation）為**兩個不同 CMS 系統**，概念不同但命名近似，G 對齊時應明確區隔。
- 值域（Barthel 0–100 / CMS 1–8）定義但寫入未驗（見①殘留）。

### ④ C-1／M-7 兩點複驗
- **① C-1 守門：🟢 已落地（更正：我初判「未落地」有誤）**。守門不在 configuration.ts/main.ts，而在 [smart-token.service.ts:16-52](backend/src/auth/smart-token.service.ts) 的 `assertNonLocalHardening()`（建構子呼叫，app bootstrap 時跑）：**任何非真本機 dev 環境**（NODE_ENV 非 development/test，含 unset/staging/preview/production）→ 偵測到對稱 HS*、或預設/佔位/過短 secret（含 `poc-dev`/`change-me`/<32 字）→ **拒啟動（throw）**；連 RS256-without-JWKS 在 P0 也一律拒啟。比我上輪建議更嚴（守門範圍涵蓋 staging/preview/unset、非僅 production）。
  - 🟢 **活證（控制中樞親跑 `security-hardening.spec` 11 passed，我 READ_ONLY 未親自複現）**：含故意違規「production/staging/未設 NODE_ENV＋預設 secret → 拒啟(throw)」「HS*／RS256-no-JWKS 仍拒啟」。證據升級＝靜態（我＋codex）＋測試級故意違規（控制中樞）。
  - ⚠️ 更正根因（QF-14）：我 sub-task4 只 grep configuration.ts/main.ts、**未重讀 smart-token.service.ts**（守門在 `＠Injectable()` 建構子 16-18 行呼叫、bootstrap 觸發），而它是在我早先讀過該檔後的漂移窗口才由 Lane-B 加入；codex 以 fresh read 讀到正確版、判「守門已落地」——**衝突經獨立複現解決：codex 對、我 stale**。
- **② M-7：🟢 已擋**。admin op **不再由任何 SMART scope（含 system/*.read/*.*）取得**，改綁獨立 claim `ltcsng_admin`：scope-mapper [SmartScopeMapper.java:124](infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/SmartScopeMapper.java) 經 `adminOps(claims)` 授權、攔截器 [LtcsngAuthorizationInterceptor.java:83](infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java) 的租戶豁免也改 key 在 `adminOps(claims)`。`system/*.read` 無 ltcsng_admin → 無 admin-op allow、$reindex 被 denyAll＋租戶檢查雙重擋。破壞性 partition-management 一律不在白名單。M-7 兩層皆修。
  - 🟢 **runtime 活證（控制中樞回報 Lane-I 親跑，我 READ_ONLY 未親自複現）**：`system/*.*`→$reindex **403**、帶 admin claim→200、mutation 對照。證據升級＝靜態（我）＋runtime 故意違規（Lane-I）。

### 本輪 Critical/Major 清單（兩家彙整後）
- **C-1【Critical→已降級】** 守門**已落地**（smart-token.service.ts:16-52，非本機+預設/HS* 拒啟），比建議更嚴；偽造鏈在非本機環境被 boot-time fail-closed 擋住。殘留僅「RS256/JWKS 正式佈線」屬部署事項（P0 不做部署）。
- **NEW Major（codex 抓、我同列）** 評估值域（Barthel 0–100、CMS 1–8）只宣告常數、**執行期無驗證**（[assessment-codes.ts:13](backend/src/assessment/assessment-codes.ts)），通用端點可寫入越界值 → 資料完整性問題（非隔離問題）。
- **【Major｜既有殘留】** 去識別鐵規「人員姓名英文亂碼」未物理強制（結構化 HumanName 全保留）；型別驅動去識別列上線前必做。
- Minor：兩個 CMS 系統（intake cms-level vs assessment cms-disability-level）待 G 去衝突；評估碼待對齊 G 正式 ValueSet。

### 繼承判定（給控制中樞一句話）
**繼承成立**：評估無專屬寫入端點，Observation 走通用 type-agnostic FhirController＋WritePipeline＋TenantAuthz，租戶隔離/去識別/patient-scope 自動繼承，無評估專屬繞過。**整合層無未解 Critical**（C-1 守門已落地、M-7 已修）；待處理為 NEW Major（評估值域未驗）＋既有去識別鐵規殘留。

### ⚠️ 證據形態聲明（反宣稱閘：更新後）
- **我（本 session）的證據＝靜態讀碼（file:line）＋codex 重跑 Batch3/C-1 單元測試 20/20**。我在 READ_ONLY＋無運行 HAPI，**未親自取得任何 runtime 活證**。
- **C-1 與 M-7 的「故意違規被擋」活證已由他方取得（我未親自複現，依 QF-14 僅採信其回報、與我靜態判讀一致）**：
  - C-1：控制中樞親跑 `security-hardening.spec` **11 passed**（production/staging/unset＋預設 secret → 拒啟；HS*／RS256-no-JWKS 拒啟）。
  - M-7：Lane-I runtime **`system/*.*`→$reindex 403、admin claim→200、mutation 對照**。
- **仍待的活證（低優先殘留）**：繼承（Observation 的活體租戶隔離/去識別）runtime 直測——我靜態已確認「無專屬端點、走通用管線」足以支持繼承成立，runtime 直測列切換窗口低優先。
- 結論：C-1／M-7 證據等級＝靜態＋他方故意違規活證（可視為已達實證）；繼承＝靜態成立＋runtime 直測低優先殘留。
