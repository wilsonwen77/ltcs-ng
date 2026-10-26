# backend BFF — 驗證報告 (VERIFY)

> 任務：長照平台 P0 PoC 業務 BFF（NestJS + TypeScript）。聚焦 Codex 兩個必補：
> SMART on FHIR v2 server 端授權、🔴 租戶逐物件授權（C-01）＋雙租戶越權攻防測試（QF 故意違規被擋實證）。
> 僅施工 `D:\life\ltcs-ng\backend\`。

## 1. 交付狀態（第一段先講）

🟢 **已驗證**：scaffold 可編譯、測試全綠、越權攻防「故意違規被擋」有實測輸出（CROSS-TENANT/UNTAGGED/MISSING-TOKEN 皆 403）。
🟡 **部分完成**：`$export`/`_include`/`chained` 僅以單元/模擬下游 e2e 覆蓋；尚未對真 HAPI 實跑（PoC 期間 HAPI 另組負責、可能未起）。
🔴 **未完成（需要但未做）**：chained search 專項 e2e（已以 `it.todo` 佔位）、對真 HAPI 的整合煙霧測試、租戶標記的「寫入端」強制（本 PoC 聚焦讀取/查詢授權）。

## 2. 執行環境與命令（新鮮證據）

- 時間：2026-10-22（台北）
- Node：v24.14.1 ／ npm：11.11.0（package.json engines 要求 >=20）
- 指令與 exit code：

| 指令 | 結果 | exit |
|---|---|---|
| `npm install --workspaces=false --install-links=false` | added 627 packages | 0 |
| `npm run build`（nest build） | 產出 dist/ | 0 |
| `npm run lint`（tsc --noEmit，含 test） | 無型別錯誤 | 0 |
| `npm test`（jest） | **2 suites passed / 32 passed / 1 todo / 0 failed** | 0 |

> 隔離說明：以 `--workspaces=false` 於 `backend/` 就地安裝，`backend/node_modules` 完全自足
> （已實測移除 repo root 的 hoist `node_modules` 後 `npm test` 仍 32 passed、且 root 不再被重建）。
> 未修改 `backend/` 以外任何檔案。

## 3. 雙租戶越權攻防實測（＝QF 故意違規被擋）

測試設計：`FakeFhirStore(leaky=true)` **故意模擬下游 compartment 外洩**（回傳跨租戶資料），
以此證明攔截來自 BFF 的「伺服器端逐物件授權」，而非只靠 compartment / `_security` 過濾。
A/B 兩租戶 × family/caregiver/supervisor/system 四帳號，對 read/search/history/export/_include 做互換 ID。

實測輸出（節錄，`npx jest test/cross-tenant.e2e-spec.ts`，exit 0）：

```
read 互換 ID：A 租戶帳號取 B 租戶資源 → 403
  √ familyA 讀 B 租戶 Patient/pat-B1 → 403 CROSS-TENANT
  √ caregiverA 讀 B 租戶 Patient/pat-B1 → 403 CROSS-TENANT
  √ supervisorA 讀 B 租戶 Patient/pat-B1 → 403 CROSS-TENANT
  √ systemA 讀 B 租戶 Patient/pat-B1 → 403 CROSS-TENANT
  √ 同租戶 read 正常：familyA 讀 pat-A1 → 200 且只見 A
  √ 未標租戶資源 → 403 UNTAGGED (fail-closed)
search 互換：leaky 下游吐 A+B，BFF 必須攔下任何跨租戶可見
  √ familyA / caregiverA / supervisorA / systemA search Patient → 不得見到 B 租戶
  √ B 帳號 search 也不得見 A
history / _include / Bundle / export 互換
  √ history 互換：A 讀 B 的 _history → 403
  √ export 互換：leaky $export 含跨租戶 → 403
  √ _include 外洩：Bundle 內含 B 租戶 include 資源 → 403
  ✎ todo chained search 專項 e2e (待 HAPI 可用)
無授權一律 403 (fail-closed)
  √ 缺 Bearer → 403 MISSING-TOKEN

Test Suites: 2 passed, 2 total
Tests:       1 todo, 32 passed, 33 total
```

「任一跨租戶可見即 FAIL」已落實：search/export/_include 的斷言為「若回 200 則 body 絕不可含他租戶
（`bundleLeaks()` 掃 `meta.security`），否則必須 403 CROSS-TENANT」；leaky 情境下全數回 403。

## 4. SMART on FHIR v2 授權實測（fail-closed）

`npm test` 中 `test/scope.spec.ts`（exit 0）涵蓋：

- scope 語法 `{patient|user|system}/{Resource}.{cruds}` 解析、`*` 萬用、v1 `.read/.write` 相容、非法/重複 cruds 回 null。
- `scopesAllow` fail-closed：未授權 op/resource 一律 false。
- token 驗證逐項 403：缺 token(MISSING-TOKEN)、亂簽章(INVALID-TOKEN)、錯 issuer(BAD-ISSUER)、
  錯 audience(BAD-AUDIENCE)、過期(EXPIRED)、缺 tenant(MISSING-TENANT)、
  patient scope 缺 patient context(MISSING-PATIENT-CONTEXT)、缺 client(MISSING-CLIENT)。

## 5. 施工過程抓到並修正的真實缺陷（測試先紅後綠）

🔴→🟢 **路由遮蔽缺陷**：`GET /fhir/:resourceType/$export` 原被泛用 read 路由 `:resourceType/:id`
吃掉（id=`$export`），且 Express 4 的 path-to-regexp **不跳脫 `$`**（視為 regex 行尾錨點），
字面 `$export` 永遠比不中 → export 竟回 200。
修正：(a) 將 `$export` 路由宣告在 read 之前；(b) 路由改用字元類 `([$]export)`（已以 path-to-regexp 實測比中）。
此缺陷由越權測試先抓到（export 回 200 而非 403），修後轉綠——即「故意違規被擋」機制有效的佐證。

## 6. 設計摘要

- **設定化 base URL + 失敗優雅處理**：`FHIR_BASE_URL` 可覆寫；HAPI 未起時 `HapiFhirClient`
  逾時/連線失敗 → `FhirUnavailableException`(503)，不外漏堆疊。（見 `src/fhir/fhir-client.service.ts`）
- **C-01 逐物件授權**（`src/tenant/tenant-authz.service.ts`）：對每個回傳物件從
  `meta.security`（system = `TENANT_SECURITY_SYSTEM`）取租戶碼，與 token.tenant 逐一比對；
  Bundle 逐 entry（含 `_include`/`_revinclude`/history）、`$export` 逐行 NDJSON；
  **未標租戶 = 無法證明歸屬 → 一律 403（fail-closed）**，不靠 compartment。
- **缺關鍵一律 403**：所有授權失敗統一 `AuthzForbiddenException`(403) + 穩定 error code（`src/common/authz-error.ts`）。

## 7. 殘留 TODO（🔴/🟡）

- 🔴 chained search 專項 e2e（`it.todo`）：需真 HAPI 驗證 chained 參照目標資源的租戶標記。
- 🔴 對真 HAPI 的整合煙霧測試（本輪僅模擬下游；`infra/` 由子代理1 負責起 HAPI）。
- 🟡 寫入端（create/update transaction Bundle）的租戶強制與 `$export` 非同步 polling（Accepted/202→輪詢）本 PoC 未納入。
- 🟡 PoC 用對稱 HS256；正式需改非對稱 + JWKS 輪替、break-glass 稽核事件（對齊 SPEC 決策4）。
- 🟡 `npm audit` 回報 59 項弱點（多來自 supertest/multer 等 devDeps 傳遞相依）；PoC 不阻擋，正式前需處理。

## 8. 端到端啟動（待 infra 就緒）

```bash
cd backend
cp .env.example .env            # 可留預設；HAPI 未起亦可啟動，呼叫 FHIR 時優雅回 503
npm install --workspaces=false
npm run start:dev               # http://localhost:3001 ; GET /health 可驗活
npm test                        # 越權攻防 + SMART 授權全測
```
