# Codex delta 複審-1 收據（4 修復）
- 時間 2026-10-28｜區間 c8d7f71..25a808d｜唯讀 sandbox
- 判定：退修（#1 #2 已關閉；#5 部分；#4 未關閉）

1. #1 受控健保碼表預設 deny：已關閉

- create、update、delete 都在 storage 落地 hook 最前面執行 deny：[LtcsngAuthorizationInterceptor.java](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:163)。
- 固定 id、canonical、request path id 任一命中即視為受控目標：[同檔](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:215)。
- PATCH、conditional update 與 transaction entry 最終都收斂為 storage create/update/delete，因此會經上述 hook；未看到另一路直接落地旁路。
- admin 例外仍要求已驗 claim，且只能是 DEFAULT＋固定 id＋canonical：[同檔](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:238)。
- BFF 也已改成固定 id 或 canonical 任一命中即拒：[write-pipeline.service.ts](D:/life/ltcs-ng/backend/src/fhir/write-pipeline.service.ts:68)。

殘留：新增測試是直接呼叫 hook，沒有 fresh 真 HAPI PATCH／conditional／transaction E2E；這是驗證債，不構成目前可見旁路。

2. #5 DEFAULT CodeSystem 唯讀收斂：部分關閉

- 一般 tenant token 的跨租戶放寬已收斂：READ/VREAD 只有固定 id 可走共享豁免，SEARCH/HISTORY 已移除：[LtcsngAuthorizationInterceptor.java](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:265)。
- 但非 admin token 若本身帶 `tenant=DEFAULT` 加 `CodeSystem.read`，仍會通過正常租戶相等判斷並取得泛用 CodeSystem read 規則，因此仍可列舉／讀其他 DEFAULT CodeSystem：[同檔](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:103)、[SmartScopeMapper.java](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/SmartScopeMapper.java:117)。
- type-level `$validate-code` 仍未綁定 NHI canonical：[LtcsngAuthorizationInterceptor.java](D:/life/ltcs-ng/infra/hapi-custom-image/interceptors/src/main/java/com/ltcsng/fhir/LtcsngAuthorizationInterceptor.java:274)。目前 DEFAULT 僅預期放公開 NHI 碼表時可接受；日後放入限制性碼表會形成驗碼 oracle。

這仍是 Minor／發行端 invariant 缺口，不是本輪主要退修原因。

3. #4 loader 樂觀鎖：未關閉（Major）

主 PUT 前置條件有補上，但回滾競態仍存在：

- 程式先讀回資源，再把「讀回時看到的 ETag」設成 `ourETag`：[loader.mjs](D:/life/ltcs-ng/infra/terminology-loader/src/loader.mjs:181)。
- 若我方 PUT 成功為 v2，但讀回前他人寫成 v3，程式會把 v3 的 ETag 當成我方版本；讀回內容驗證失敗後，回滾便帶 `If-Match: v3` 覆蓋他人的 v3：[同檔](D:/life/ltcs-ng/infra/terminology-loader/src/loader.mjs:193)。
- 我以唯讀 inline 模擬重現，實際輸出為：
  `{"error":"readback terminology content mismatch; global CodeSystem change rolled back","rollbackIfMatch":"W/\"3\""}`。
- 另一殘留窗是 PUT 已落地但 response 遺失：程式設 `rollbackNeeded=true`，但沒有我方 ETag，接著用空 guard 做無條件回滾：[同檔](D:/life/ltcs-ng/infra/terminology-loader/src/loader.mjs:172)、[同檔](D:/life/ltcs-ng/infra/terminology-loader/src/loader.mjs:194)。
- 現有 11 個 loader 測試 fresh 全綠，但新增測試只模擬「回滾收到 412」，沒有覆蓋上述 PUT→他人插入→readback 的競態。

4. #2 OCR 完整性與 compose：已關閉

- local CPU 模式缺 DIR／SHA 會 LTCS-OCR-031 拒絕，逃生口只有精確 `OCR_ALLOW_UNVERIFIED_MODEL=1`：[model-integrity.ts](D:/life/ltcs-ng/infra/ocr-worker/src/ocr/model-integrity.ts:22)。
- local 分支確實呼叫完整性解析，再建立 Tesseract worker；不會自動退回 stub/Gemini：[index.ts](D:/life/ltcs-ng/infra/ocr-worker/src/index.ts:47)。
- 辨識前逐語言驗本機檔 SHA，並以 `cacheMethod:none` 消除快取旁路：[tesseract-engine.ts](D:/life/ltcs-ng/infra/ocr-worker/src/ocr/tesseract-engine.ts:55)。
- compose 預設 `OCR_LOCAL_CPU=1`、固定模型目錄與 SHA、唯讀掛載：[docker-compose.yml](D:/life/ltcs-ng/infra/docker-compose.yml:191)。

殘留：模型檔缺失／錯 hash 是首筆辨識時 fail-closed，不是容器啟動時拒啟；安全性不旁路，但可用性監控需知道這個時點差異。

5. #3 ValueSet／現行 HAPI 部署：仍未閉合，符合本輪紅線安排

