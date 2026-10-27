# MedicationStatement — Role/Scope Provisioning 與 Allow/Deny 矩陣（文件）

> 任務 B（packet `ltcs-ng-10pm-b-keycloak`，runId `claude-10pm-20261027`）。
> **這是可重建的設計文件，不執行正式 provisioning、不含任何 secret。** 寫者範圍限 `infra/hapi-custom-image/**`。
> 來源（已核對 sha256）：`.claude/intent/ACTIVE.md`＝`13d7f5df…`、`AGENTS.md`＝`9cf034c0…`（封包值相符）。
> 實作依據（只讀盤點）：`SmartScopeMapper.java`／`LtcsngAuthorizationInterceptor.java`（server 層授權）、`backend/src/medication-statement/medication-statement.controller.ts`（BFF 行為）、`backend/src/tenant/tenant-authz.service.ts`（租戶/compartment）。

## 1. 目的／非目標
- 目的：定義 MedicationStatement 的角色→SMART scope→HAPI 授權規則對應，與 **allow/deny 矩陣**（含 `MedicationStatement.r`／`.c` 與 create-only replay deny），供日後正式 provisioning **可重建**。
- 非目標：不執行正式環境 provisioning、不改 `docker-compose.yml`、不提交密鑰。
- 停止條件：任何需要 Wilson 變更窗的正式環境動作 → 停、回控制中樞。

## 2. SMART scope 文法（server 權威來源）
`SmartScopeMapper.SCOPE` 嚴格文法：`^(patient|user|system)/(\*|ResourceType)\.(read|write|\*|[cruds]+)$`
- `c`=create、`u`=update、`d`=delete（寫）；`r`=read、`s`=search（讀）。`write`=c+u（**不含 d**）。
- claim 來源優先序：`smart_scope` → `scope` → `scp`（見 `SmartScopeMapper.safeScope`）。
- patient-scope 需 `patient` claim（launch patient 裸 id）；跨病人由 compartment 深掃擋。
- 租戶：`tenant` claim 必須＝請求 URL partition（`LtcsngAuthorizationInterceptor` fail-closed）；資源 `meta.security`（system `https://ltcs-ng.tw/fhir/tenant`）per-entry 歸屬（`TenantProvenanceGuard`）。

## 3. 角色 → SMART scope 對應（可重建）
> 角色為邏輯分類；實際以 Keycloak client scope / role mapper 發出 `smart_scope`＋`tenant`＋`patient`（patient-scope 時）claim。**不含任何 secret**。

| 邏輯角色 | 典型 SMART scope（smart_scope claim） | 說明 |
|---|---|---|
| 病人本人（patient launch） | `patient/Patient.r patient/MedicationStatement.rc` | 僅本人 compartment；可讀＋建用藥紀錄，**不可改/刪** |
| 照護人員／藥師（user，租戶內） | `user/Patient.r user/MedicationStatement.rc` | 租戶內讀＋建；不可改/刪（create-only 政策） |
| 唯讀查詢（user） | `user/Patient.r user/MedicationStatement.r` | 只讀 |
| 系統整合（system，受租戶限） | `system/MedicationStatement.r`（＋必要時 `.c`） | 仍受攔截器租戶檢查；admin op 另由 `ltcsng_admin` claim（非本矩陣範圍） |

備註：BFF `POST /medication/statements` 實測需要 **三個** scope 同時成立：`Patient.r`＋`MedicationStatement.r`＋`MedicationStatement.c`（`medication-statement.controller.ts:51-53`）。

## 4. Allow/Deny 矩陣（MedicationStatement）
| 動作 | patient-scope（本人） | user-scope（租戶內） | 跨租戶 | 跨病人（patient-scope） | 依據 |
|---|---|---|---|---|---|
| **read `.r`** | ✅ 有 `patient/..r`＋本人 compartment | ✅ 有 `user/..r`＋租戶相符 | ❌ 403（token.tenant≠URL／meta.security≠tenant） | ❌ 403（compartment 深掃／`enforcePatientScope`） | SmartScopeMapper read 規則；TenantProvenanceGuard；PatientCompartmentGuard |
| **create `.c`** | ✅ 有 `patient/..c`＋本人＋租戶 tag 相符 | ✅ 有 `user/..c`＋租戶 | ❌ 403 | ❌ 403 | controller requireScope c；write-pipeline stampWriteTenant |
| **create replay（同 tenant+patient+nhiCode 重送）** | 🟡 **deny 重複落地**：`conditionalCreate If-None-Exist=identifier=<dedupe-system>\|<sha256(tenant\0patient\0nhiCode)>&status=active&_security=<tenant>` → 已存在 active 同鍵回 `created=false`（200、回既有），**不產生第二筆** | 同左 | ❌ 403（租戶） | ❌ 403 | controller:90-111（server 衍生 opaque dedupe，caller 不可竄改邊界） |
| **update `.u`** | ❌ deny（patient/user 無 `u`／`write` 未授予；且 controller 無 update 端點） | ❌ deny | ❌ | ❌ | create-only 政策；SmartScopeMapper `write`=c+u 須明確授予，矩陣不授予 u |
| **delete `.d`** | ❌ deny（patient-scope 硬規不建 delete 規則；user 未授予 d） | ❌ deny（未授予 d） | ❌ | ❌ | SmartScopeMapper：patient-scope `del && !patientCtx` 才建 delete；本矩陣 user 不含 d |

**create-only replay deny 要點**：
- dedupe key 由**伺服器**以 `sha256(tenant \0 patientId \0 nhiCode)` 衍生（hex），caller 無法用自訂 id/identifier 竄改去重邊界。
- 冪等界＝per-tenant（`_security` 租戶 tag 併入 If-None-Exist），各租戶各自一筆、不互相干擾。
- replay（重放同一建立）**不報錯、不重複落地**：回既有資源＋`created=false`；真正新建才 `created=true`（201）。

## 5. 可重建 provisioning 說明（範本、不執行、無 secret）
> 以下為**設計範本**，正式執行需 Wilson 變更窗。所有密鑰以 placeholder 表示、**不得填入實值**。

1. Keycloak realm `ltcsng` 建立 client scope `smart_med_statement`，掛 **hardcoded/script claim mapper** 輸出：
   - `smart_scope`（依角色，見 §3）
   - `tenant`（該 client 綁定之租戶，如 `tenant-A`）
   - `patient`（僅 patient-scope launch；由前端/BFF 於 launch 時帶入，非靜態）
   - `aud=ltcsng-fhir`
2. 角色→client scope 指派（kcadm 範本，佔位、不執行）：
   ```
   # 僅示意，不含 secret、不在此執行
   kcadm.sh update clients/<CLIENT_UUID>/optional-client-scopes/<SCOPE_UUID> -r ltcsng
   ```
   client secret、admin 密碼一律走部署環境 secret 注入（`infra/secrets/*.env`／KMS），**不入本文件、不入 git**。
3. HAPI 端無須額外 provisioning：授權規則由 image 內 `custom-interceptor-classes`（`LtcsngAuthorizationInterceptor`＋`LtcsngSearchNarrowingInterceptor`）於執行期依 token claim 生效。

## 6. Acceptance 對應
- **B1（角色矩陣含 MedicationStatement.r/c 與 replay deny）**：見 §3 角色表、§4 allow/deny 矩陣（r/c allow、u/d deny、replay deny 行）。
- **B2（secret scan clean）**：本文件無任何密鑰值，僅 placeholder（`<CLIENT_UUID>`／`<SCOPE_UUID>`／`<CLIENT_SECRET>` 類佔位）。

## 7. 殘留／未驗證
- 🟠 本文件為**設計**，未對真實 Keycloak realm 驗證 client scope mapper 實際輸出（需變更窗＋正式環境，屬紅線）。
- 🟠 §3 角色↔scope 的具體 Keycloak 物件（client/scope UUID）依部署實例而定，本文件以邏輯角色描述。
- 🟠 `system`-scope 的 MedicationStatement 寫入是否開放，依營運政策待 Wilson 定（本矩陣預設僅 read，create 標「必要時」）。
