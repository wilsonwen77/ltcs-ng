# Codex 整合階段 L 異質審收據（Mode 1）

- 時間：2026-10-28 台北｜區間：48c0ab3..c8d7f71｜模式：codex exec 唯讀 sandbox｜codex-cli 0.153.4
- 判定：**退修**（4 Major＋1 Minor）｜tokens used 186,424

結論：**退修**。本輪找到 4 項 Major、1 項 Minor；其中 DEFAULT 分區仍有非 terminology-admin 覆寫健保碼表的跨模組路徑，未符合凍結驗收。

## 主要發現

1. **Major｜非 terminology-admin 仍可能覆寫 DEFAULT 健保碼表**

   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:104-108`
   - `infra/hapi-custom-image/.../SmartScopeMapper.java:123-125`
   - `backend/src/fhir/write-pipeline.service.ts:63-67`
   - `backend/src/fhir/fhir.controller.ts:175-192`

   可利用情境：取得可信 issuer 簽發的 `tenant=DEFAULT`、`user/CodeSystem.write` token，但沒有 `ltcsng_terminology_admin`。租戶比較因兩邊都是 DEFAULT 而通過，普通 SMART scope 又授予 CodeSystem write。再 PUT `CodeSystem/ltcs-NHIDrugCode`，body 故意省略或更換 `url`，後端只按 canonical 擋、不按固定 id 擋，便可穿過兩層守衛並覆寫固定 id。

   `LTCS-AUTHZ-019` 目前只在已設定 `UD_TERMINOLOGY_ADMIN` 時執行（`LtcsngAuthorizationInterceptor.java:201-220`），因此它是「admin 例外的形狀檢查」，不是「所有人不得碰受控碼表」的拒絕閘。

2. **Major｜OCR 完整性可由缺少環境變數直接旁路，且 compose 未接上地端引擎**

   - `infra/ocr-worker/src/index.ts:48-67`
   - `infra/ocr-worker/src/ocr/tesseract-engine.ts:74-84`
   - `infra/docker-compose.yml:185-198`

   compose 沒有設定 `OCR_LOCAL_CPU=1`、`OCR_MODEL_DIR`、`OCR_MODEL_SHA256` 或模型唯讀掛載，所以目前實際走 `stub/gemini` 舊分支。即使人工只打開 `OCR_LOCAL_CPU=1`，模型 SHA 缺失也只印警告，之後從外部 URL 下載模型；完整性不是 fail-closed。

   `cacheMethod:'none'` 在完整性設定存在時確實關閉快取旁路，但「不設定完整性」本身就是旁路。

3. **Major｜ValueSet 沒有部署接線，移除 version 後仍無法保證 binding 可解析**

   - `packages/fhir-ig/src/generateMedication.ts:68-72,99-109`
   - `infra/terminology-loader/src/loader.mjs:140-166`
   - `infra/docker-compose.yml:150-158`
   - `infra/load-ig.md:67-69`

   移除 NHI include 的空殼版號本身正確；但 loader 只 PUT `CodeSystem/ltcs-NHIDrugCode`，compose 也只掛 CodeSystem 與 manifest，沒有載入 `ValueSet-NHIDrugCode`、`ValueSet-MedicationCode`。專案文件更明列 IG 尚未實際安裝。

   因此 profile 的 `https://fhir.ltcs-ng.tw/ValueSet/MedicationCode` binding 目前只有檔案存在，沒有可重現的 HAPI 部署期解析路徑。

4. **Major｜loader 回滾有併發覆寫風險**

   - `infra/terminology-loader/src/loader.mjs:142-160`
   - `infra/terminology-loader/src/loader.mjs:167-183`

   loader 先 GET snapshot、再無條件 PUT；失敗時又無條件 PUT 舊 snapshot。沒有 ETag／`If-Match` 或維護鎖。

   可利用／事故情境：A loader 取舊版 snapshot 後，B 完成新版更新；A 後續驗證失敗，便把 B 的合法新版覆蓋回舊版。這會造成已驗證碼表被回滾，且 loader 仍只回報自己的 rollback 成功。

5. **Minor｜全域唯讀放寬涵蓋所有 CodeSystem，不只指定健保碼表**

   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:106-108`
   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:228-234`

   `sharedTerminologyRead` 只檢查資源型別與操作，沒有核對 `ltcs-NHIDrugCode` id 或 canonical。因此一般租戶的 `CodeSystem.read` scope 可搜尋、讀取與 history 查詢 DEFAULT 內所有 CodeSystem。若未來放入內部或限制性碼表，權限範圍會超出凍結規格。

## A–E 逐項判斷

- **A 授權旁路：不通過。** 存在上述 DEFAULT 非 admin 寫入路徑；admin claim 在非 DEFAULT、但 token tenant 與 URL tenant 相同時，mapper 也仍產生 admin instance 規則，僅依 HAPI「CodeSystem 不可分區」的下游限制兜底。JWT 本身有 RS256、issuer、audience 驗證（`SmartJwtValidator.java:38-45`），未找到直接偽造簽章的方法；但 repo 沒有 Keycloak claim mapper 實體，無法證明 claim 只會簽給專用 client。PATCH 最終會走 update storage hook；transaction/conditional update 未見新增的獨立放行旁路。

- **B 寫入守衛：部分通過。** 遞迴物件走訪可覆蓋 contained、Bundle、Parameters、Identifier 與巢狀 coding；history、`_include` 是讀出，不是寫入位置。純文字 `CodeableConcept.text` 不帶 NHI system，仍可保存。缺口是保留 CodeSystem 只按 URL、不按固定 id 擋；legacy 清單在目前專案搜尋到的命名空間內一致，但不是完整的歷史命名空間登錄表。

- **C 跨租戶隔離：通過，帶一項最小權限 Minor。** 新分支限定 `CodeSystem`，未見弱化 Patient／MedicationStatement 的 tenant 或 patient compartment。active list 在跨 launch patient 時於查詢前回 403（`medication-statement.controller.ts:154-162`）；跨租戶由 partition/readback enforce 拒絕。403 與 404 都不依資源是否存在而回傳額外內容。唯一放寬過度是所有 DEFAULT CodeSystem 唯讀。

- **D 契約／資料流：不通過。** canonical 全專案主要執行路徑一致為 `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`；去掉 version 的語意正確。但 ValueSet 沒有部署接線，不能宣稱部署期 binding 可解析。

- **E 地端 OCR：不通過。** `worker.recognize(realPath)` 使用本機 WASM，程式中未見影像或 OCR 原文外送；Gemini 影像 adapter 也在外呼前固定拒絕。問題是正式入口未啟用本機管線，模型 SHA 又是選配，所以模型完整性可旁路。

## 我做了什麼

🟢 實讀指定 Git 區間、關鍵原始碼、支援設定、測試形狀與部署接線；`git diff --check 48c0ab3..c8d7f71` 為 exit 0。  
🟡 因唯讀限制，沒有執行會產生 build/test 產物的測試；以上為靜態可重現判斷。  
🟠 反方證據：HAPI 目前會拒絕 tenant partition 的 CodeSystem，能兜住部分非 DEFAULT 路徑；但不能兜住 `tenant=DEFAULT` 的普通寫 scope。  
🔴 尚需修復上述 Major，並新增 DEFAULT 非 admin、錯 canonical 固定 id、ValueSet 真部署解析、模型設定缺失及雙 loader 競態測試。

P9 入口：本輪為 CLI／原始碼審查；UI 與訪客入口不適用。四面驗證涵蓋呼叫端、HAPI 授權、儲存／部署及失敗／回滾面。

**總判定：退修——受控健保碼表仍有 DEFAULT 非 admin 寫入旁路，且 ValueSet、地端 OCR 與回滾併發尚未完成整合閉環。**

下一步：由 Claude 優先修正「DEFAULT CodeSystem 寫入一律先 deny、僅固定 admin＋固定 id/canonical 例外」，再處理 ValueSet 部署、OCR 強制模型完整性及 loader 樂觀鎖；修後只需把受影響差異交回我做 delta 複審。
tokens used
186,424
結論：**退修**。本輪找到 4 項 Major、1 項 Minor；其中 DEFAULT 分區仍有非 terminology-admin 覆寫健保碼表的跨模組路徑，未符合凍結驗收。

## 主要發現

1. **Major｜非 terminology-admin 仍可能覆寫 DEFAULT 健保碼表**

   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:104-108`
   - `infra/hapi-custom-image/.../SmartScopeMapper.java:123-125`
   - `backend/src/fhir/write-pipeline.service.ts:63-67`
   - `backend/src/fhir/fhir.controller.ts:175-192`

   可利用情境：取得可信 issuer 簽發的 `tenant=DEFAULT`、`user/CodeSystem.write` token，但沒有 `ltcsng_terminology_admin`。租戶比較因兩邊都是 DEFAULT 而通過，普通 SMART scope 又授予 CodeSystem write。再 PUT `CodeSystem/ltcs-NHIDrugCode`，body 故意省略或更換 `url`，後端只按 canonical 擋、不按固定 id 擋，便可穿過兩層守衛並覆寫固定 id。

   `LTCS-AUTHZ-019` 目前只在已設定 `UD_TERMINOLOGY_ADMIN` 時執行（`LtcsngAuthorizationInterceptor.java:201-220`），因此它是「admin 例外的形狀檢查」，不是「所有人不得碰受控碼表」的拒絕閘。

2. **Major｜OCR 完整性可由缺少環境變數直接旁路，且 compose 未接上地端引擎**

   - `infra/ocr-worker/src/index.ts:48-67`
   - `infra/ocr-worker/src/ocr/tesseract-engine.ts:74-84`
   - `infra/docker-compose.yml:185-198`

   compose 沒有設定 `OCR_LOCAL_CPU=1`、`OCR_MODEL_DIR`、`OCR_MODEL_SHA256` 或模型唯讀掛載，所以目前實際走 `stub/gemini` 舊分支。即使人工只打開 `OCR_LOCAL_CPU=1`，模型 SHA 缺失也只印警告，之後從外部 URL 下載模型；完整性不是 fail-closed。

   `cacheMethod:'none'` 在完整性設定存在時確實關閉快取旁路，但「不設定完整性」本身就是旁路。

3. **Major｜ValueSet 沒有部署接線，移除 version 後仍無法保證 binding 可解析**

   - `packages/fhir-ig/src/generateMedication.ts:68-72,99-109`
   - `infra/terminology-loader/src/loader.mjs:140-166`
   - `infra/docker-compose.yml:150-158`
   - `infra/load-ig.md:67-69`

   移除 NHI include 的空殼版號本身正確；但 loader 只 PUT `CodeSystem/ltcs-NHIDrugCode`，compose 也只掛 CodeSystem 與 manifest，沒有載入 `ValueSet-NHIDrugCode`、`ValueSet-MedicationCode`。專案文件更明列 IG 尚未實際安裝。

   因此 profile 的 `https://fhir.ltcs-ng.tw/ValueSet/MedicationCode` binding 目前只有檔案存在，沒有可重現的 HAPI 部署期解析路徑。

4. **Major｜loader 回滾有併發覆寫風險**

   - `infra/terminology-loader/src/loader.mjs:142-160`
   - `infra/terminology-loader/src/loader.mjs:167-183`

   loader 先 GET snapshot、再無條件 PUT；失敗時又無條件 PUT 舊 snapshot。沒有 ETag／`If-Match` 或維護鎖。

   可利用／事故情境：A loader 取舊版 snapshot 後，B 完成新版更新；A 後續驗證失敗，便把 B 的合法新版覆蓋回舊版。這會造成已驗證碼表被回滾，且 loader 仍只回報自己的 rollback 成功。

5. **Minor｜全域唯讀放寬涵蓋所有 CodeSystem，不只指定健保碼表**

   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:106-108`
   - `infra/hapi-custom-image/.../LtcsngAuthorizationInterceptor.java:228-234`

   `sharedTerminologyRead` 只檢查資源型別與操作，沒有核對 `ltcs-NHIDrugCode` id 或 canonical。因此一般租戶的 `CodeSystem.read` scope 可搜尋、讀取與 history 查詢 DEFAULT 內所有 CodeSystem。若未來放入內部或限制性碼表，權限範圍會超出凍結規格。

## A–E 逐項判斷

- **A 授權旁路：不通過。** 存在上述 DEFAULT 非 admin 寫入路徑；admin claim 在非 DEFAULT、但 token tenant 與 URL tenant 相同時，mapper 也仍產生 admin instance 規則，僅依 HAPI「CodeSystem 不可分區」的下游限制兜底。JWT 本身有 RS256、issuer、audience 驗證（`SmartJwtValidator.java:38-45`），未找到直接偽造簽章的方法；但 repo 沒有 Keycloak claim mapper 實體，無法證明 claim 只會簽給專用 client。PATCH 最終會走 update storage hook；transaction/conditional update 未見新增的獨立放行旁路。

- **B 寫入守衛：部分通過。** 遞迴物件走訪可覆蓋 contained、Bundle、Parameters、Identifier 與巢狀 coding；history、`_include` 是讀出，不是寫入位置。純文字 `CodeableConcept.text` 不帶 NHI system，仍可保存。缺口是保留 CodeSystem 只按 URL、不按固定 id 擋；legacy 清單在目前專案搜尋到的命名空間內一致，但不是完整的歷史命名空間登錄表。

- **C 跨租戶隔離：通過，帶一項最小權限 Minor。** 新分支限定 `CodeSystem`，未見弱化 Patient／MedicationStatement 的 tenant 或 patient compartment。active list 在跨 launch patient 時於查詢前回 403（`medication-statement.controller.ts:154-162`）；跨租戶由 partition/readback enforce 拒絕。403 與 404 都不依資源是否存在而回傳額外內容。唯一放寬過度是所有 DEFAULT CodeSystem 唯讀。

- **D 契約／資料流：不通過。** canonical 全專案主要執行路徑一致為 `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`；去掉 version 的語意正確。但 ValueSet 沒有部署接線，不能宣稱部署期 binding 可解析。

- **E 地端 OCR：不通過。** `worker.recognize(realPath)` 使用本機 WASM，程式中未見影像或 OCR 原文外送；Gemini 影像 adapter 也在外呼前固定拒絕。問題是正式入口未啟用本機管線，模型 SHA 又是選配，所以模型完整性可旁路。

## 我做了什麼

🟢 實讀指定 Git 區間、關鍵原始碼、支援設定、測試形狀與部署接線；`git diff --check 48c0ab3..c8d7f71` 為 exit 0。  
🟡 因唯讀限制，沒有執行會產生 build/test 產物的測試；以上為靜態可重現判斷。  
🟠 反方證據：HAPI 目前會拒絕 tenant partition 的 CodeSystem，能兜住部分非 DEFAULT 路徑；但不能兜住 `tenant=DEFAULT` 的普通寫 scope。  
🔴 尚需修復上述 Major，並新增 DEFAULT 非 admin、錯 canonical 固定 id、ValueSet 真部署解析、模型設定缺失及雙 loader 競態測試。

P9 入口：本輪為 CLI／原始碼審查；UI 與訪客入口不適用。四面驗證涵蓋呼叫端、HAPI 授權、儲存／部署及失敗／回滾面。

**總判定：退修——受控健保碼表仍有 DEFAULT 非 admin 寫入旁路，且 ValueSet、地端 OCR 與回滾併發尚未完成整合閉環。**

下一步：由 Claude 優先修正「DEFAULT CodeSystem 寫入一律先 deny、僅固定 admin＋固定 id/canonical 例外」，再處理 ValueSet 部署、OCR 強制模型完整性及 loader 樂觀鎖；修後只需把受影響差異交回我做 delta 複審。
