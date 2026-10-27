# 智慧照護藥品接管：問題與處理台帳（2026-10-27）

> 狀態：施工中，未落版。這份台帳列「已修、已證、仍阻擋」，不等同交付證明。

> 進度估算：整體約 72%，約 28% 尚未完成。第三輪已完成 HAPI 術語載入器隔離活證；第四輪完成 MedicationStatement 前端縱向接線；第五輪已完成 server-side conditional create、落地後讀回、權限反例與同病人候選切換晚回防護；第六輪完成 OCR Redis/AOF 原文留存防線（queue deny、AES-256-GCM artifact、TTL janitor、metadata-only return）。fresh：backend 449 passed／37 skipped、frontend 329 passed、OCR 33 passed、三側 build 綠。正式 Keycloak scope、真 HAPI E2E、本機 OCR source handle、去識別文字 gateway、官方 L2 與 QF final gate 未完成。尚未對運行中的 HAPI 寫入，故不得宣稱主系統已有完整碼表或完整個案用藥史。

## 本輪接手交接（供 Claude／其他 AI）

- 我已改動：MedicationStatement 專用 controller/module、冪等測試、前端專用 API 與頁面鎖定、proxy 純函式契約測試，以及本台帳／進度表。
- 接手前先重跑：backend `medication-statement-idempotency.spec.ts` 10/10、backend 全套 449 passed／37 skipped、frontend 全套 327 passed、兩端 build；再檢查 `git diff --check`。
- 接手者不得直接宣稱完成：37 個 HAPI 條件測試目前是 skipped；需在隔離環境驗證真 conditional create、8 併發、跨租戶／跨病人、既有多筆 active 的 412 fail-closed。
- 不得切換現行 `ltcsng-hapi`、不得把假健保碼或前端自帶 FHIR 寫入正式主系統；任何正式 Keycloak provisioning、OCR Redis/AOF 清理、commit/final gate 都要留下新證據。

## 名詞先說清楚

- **健保碼**：本案指健保署開放資料 23715 的「健保用藥品項代號」，用來辨識可申報的藥品品項；它不是病人身分證、健保卡號或病歷號。
- **唯一網址（FHIR canonical system）**：FHIR 的 `coding.system`，等於代碼所屬字典的全球唯一名稱。本案唯一值為 `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`。只傳代碼、不傳一致 system，跨前端、後端、HAPI 時無法知道它屬於哪套字典，也無法可靠驗真，所以未統一前不得跨層寫入。

## 問題逐項處理

| 優先 | 問題 | 目前狀態 | 已做／方案 | 驗收門檻 |
|---|---|---|---|---|
| P0 | 敏感藥袋／處方箋影像可能送 Gemini | 已封鎖影像外送 | Gemini 影像 adapter 固定擲 `LTCS-OCR-007`，外呼與計費皆為 0；BullMQ 轉為不可重試 | OCR 全套、job-level 不重試、零網路／零扣費 |
| P0 | 去除人名、病人編號、身分 ID 後才可送文字 | 尚未開放 | 建立獨立流程：本機 OCR → 欄位最小化 → 姓名／身分證／病歷號／電話／地址殘留掃描 → `ApprovedMinimalText` → 選配 Gemini；任何不確定即拒絕 | allow／deny／mutation；Gemini 介面型別與 runtime 都不得接 image/base64/URI/tenant/jobId |
| P0 | OCR image／全文可能長留 Redis AOF | 未修，保持不用真敏感影像 | Job 改短效本機加密檔案 handle；BullMQ 只留狀態與去識別摘要；明確 TTL／刪除／備份政策 | Redis/AOF 搜不到影像與原始全文；過期檔自動清除 |
| P0 | 前端假健保碼寫入正式 FHIR | 已修並補旁路 | 後端不再靠資源白名單；任何巢狀 FHIR Coding／Identifier／ValueSet 明列 concept 宣稱使用唯一健保碼 system，都以本地主檔複驗。泛用路由不得建立或覆寫保留的 NHI CodeSystem。已涵蓋 MedicationStatement、MedicationDispense、Bundle、Identifier、ValueSet、CodeSystem | 真碼與 ValueSet system-only 引用 allow；假碼、假 CodeSystem、過期碼、舊 system、主檔不可用皆 deny |
| P0 | `MedicationDispense` 漏驗假碼 | 已修 | 改成遞迴掃描任何位置，不依資源名稱 | API 反例 400 + `LTCS-MED-400-UNKNOWN-NHI-CODE` |
| P1 | 高警訊藥品無可信來源卻固定 `false` | 已修 | 改成 `null＝未評估`，UI 明示「高警訊未評估」 | 後端 contract、前端解析與顯示測試 |
| P1 | CodeSystem 每週換內容仍固定 `0.1.0` | 已修產生端與 ValueSet 引用 | IG 版仍是 `0.1.0`；碼表另用整理後內容 SHA-256 產生 `0.1.0+nhi.<12碼>`，manifest 留完整 hash；NHI ValueSet 不再誤釘 IG 空殼版號 | 同內容同版、內容變動換版；跨工件測試；ETL 真資料重建 |
| P1 | OCR BullMQ/uuid production 警報 | 已修 | BullMQ `5.81.5`、ioredis `5.11.1`；production audit 0 | OCR 29/29、typecheck、build、audit 0 |
| P1 | 藥品路由未註冊／工作段落未引入主系統 | 查詢入口已修 | `/medication` 已註冊、導覽可到、只查正式本地主檔，不用 mock 假成功 | App router 測試與前端 build |
| P1 | 藥品頁沒有病人情境、未寫入／回讀 MedicationStatement | 程式層縱向接線與冪等已完成；真 HAPI 驗收未完成 | `/cases/:id/medication` 先 GET Patient，再呼叫 BFF 專用端點。server 只接受 patientId＋NHI code，以本地主檔重驗真碼，從 tenant+patient+code 衍生 opaque SHA-256，使用 identifier＋active＋tenant security 做 conditional create；命中建立或重放後皆依落地 id GET 並重驗租戶、病人及碼。前端再 GET 核對，403/503／錯 id／錯病人／錯碼不假成功 | 正式 Keycloak scope、跨租戶／跨病人／併發真 HAPI E2E、既有歷史重複資料清查 |
| P1 | 現行登入 scope 只有 `user/*.rs`，不能建立用藥史 | DEV 最小增量已接；正式未落地 | DEV caregiver/supervisor 僅加 `user/MedicationStatement.c`；既有 `user/*.rs` 提供必要 read。BFF 明確要求 Patient.r＋MedicationStatement.r＋MedicationStatement.c，create-only replay 會 403；family/system 不加 create。正式仍須可重建 Keycloak role/scope provisioning | 正式角色矩陣 allow/deny、client 設定、跨租戶／跨病人測試 |
| P1 | 完整 CodeSystem 沒載入 HAPI，IG 空殼可能覆蓋 | 隔離 E2E 已完成；現行 stack 尚未切換 | 隔離 HAPI 實證 `HAPI-1318: Resource type CodeSystem can not be partitioned`，已廢止逐租戶鏡像。正解＝`/DEFAULT` global 只存一份；loader 驗固定 canonical/id、complete、完整 SHA-256、45,217 筆，支援 404/410 初始狀態，固定 id PUT、完整讀回、真／假碼與舊值回滾。一般租戶可讀／驗碼但不可寫；只有 `ltcsng_terminology_admin=true` 專用 client 可維護 | 已過隔離首載、二次冪等、tenant read/validate allow＋PUT 403、真碼 true／假碼 false、故意失敗恢復舊值。上主系統前仍須正式 Keycloak client、容量檢查、變更窗、備份與 final gate |
| P1 | 官方 FHIR Java L2 證據過期 | 未完成 | 修 runtime-mount validator：校 jar hash、掛釘版離線 cache、network none、非 root；既有 image 缺 core cache，不能當通過 | 70 profiles + 17 extensions + 藥品 CS/VS 正反例 fresh exit 0 |
| P1 | backend production audit 仍有 5 high | 未完成 | 先做 Nest 10 patch/受控 Express overrides 可行性；Nest core 完整修復需獨立 major migration（至少 11.1.18） | 全測、auth/security regression、fresh audit；未清零前列明殘留 |
| P2 | frontend Router 仍有 2 moderate | 未完成 | 獨立 Router 7 遷移，不在救火輪強制跨主版 | 全路由、回跳、惡意路徑、build、fresh audit |
| P1 | 無本輪 QF acceptance manifest／無明確路徑提交 | 未完成 | 建 v8 task-bound manifest、fresh 四面證據、explicit-path commit；不得夾入約 140 個他人日期格式變更 | final gate exit 0、非作者 delta 審、可追溯 delivery commit |

## 固定施工順序

1. 先封安全旁路：假碼、影像外送、高警訊誤導、OCR 依賴。
2. 再完成病人情境與最小權限，才做 MedicationStatement 寫入／回讀。
3. 以隔離 HAPI 載完整術語，避免空殼覆蓋和租戶污染。
4. 補官方 L2、依賴 major migration、QF final gate 與明確路徑落版。

## 目前不可宣稱

- 不可稱「藥袋可送 Gemini」；只有未實作完成的去識別最小文字路徑將來可能開放。
- 不可稱「個案用藥史已完成」；目前只有正式主檔查詢與寫入守門。
- 不可稱「HAPI 已有完整健保術語」或「官方 L2 已通過」。
- 不可稱「已交付」；本輪尚未 final gate、尚未明確路徑 commit。

## 第三輪新鮮證據（13:04–13:59）

- loader global 模式：10 passed、0 failed；涵蓋空殼、錯 canonical、完整工件 SHA-256、manifest 漂移、空白／重複碼、`/DEFAULT` global 無 tenant tag、410 tombstone 初載／回滾、真／假碼、舊值恢復與確定 403 不做破壞性回滾。
- 真 ETL 產物離線預檢：version `0.1.0+nhi.e5f3605cf736`、count `45,217`。
- backend：439 passed／35 skipped、build exit 0；HAPI interceptor global 權限版 Docker Maven **111/111**。共享／admin 豁免只限精確 DEFAULT（null/`DEFAULT`，空字串拒絕），admin 寫刪再限固定 id/canonical；compose 預設仍舊 image，變更窗須明示 tag；loader 改用專用 secret env。
- `docker compose config --quiet`：exit 0；digest-pinned、non-root `terminology-loader` image：建置成功；容器在 network none/read-only/cap-drop 下預檢 45,217 筆成功。
- 隔離 Keycloak/Postgres/HAPI 已證：專用 admin 首載與二次重跑皆回 verified（45,217）；tenant GET 200、真碼 true、假碼 false、PUT 403 且內容未變；故意錯 known-code 後舊值恢復成功。最新版另在全新資料庫以錯 known-code 觸發「新資源 DELETE 回滾→GET 410」，再由 410 重建 verified，第二次重跑仍 verified。真 HAPI 另揭露並修復 `/DEFAULT` 路徑、410 tombstone、36 筆空 `display`；1GiB tmpfs 不足，3GiB 隔離容量成功。
- 非作者整批複審：0 Critical／0 Major。隔離三容器已精確刪除；現行 `ltcsng-hapi` 核對仍為 `ltcsng-hapi-auth:v7.4.0-0.1.0|running`，未重啟、未寫入、未切新版。

## Claude／其他 AI 接手封包（先確認，再自行下一步）

- **我已改**：ETL manifest 增加 CodeSystem 實檔 SHA-256；新增 `infra/terminology-loader/**`；compose 增加明示 profile；HAPI scope 增加 CodeSystem 型別操作，並重構 global terminology-admin 邊界；現行服務保持舊 image 運行，沒有資料寫入。
- **已否決方案**：每租戶鏡像 CodeSystem。真 HAPI 已回 `HAPI-1318`，不可重試或用旁路硬塞。
- **接手先做**：讀 intent／AGENTS／本台帳，檢查 dirty tree 與 exact targets；重跑 loader 10、backend、HAPI 111；確認 URL 必含 `/DEFAULT`，`ltcsng-terminology-loader` 專用 Keycloak client 與 hardcoded claim mapper，secret 只進 `infra/secrets/terminology.env`；未進變更窗不得設定新版 HAPI tag。
- **接手活證**：本輪隔離三件組已完成 admin global CRUD＋validate、tenant read/validate allow、tenant write deny、ValueSet `$validate-code` 403、45,217 首載、二次冪等、舊值恢復，以及新資源失敗 DELETE→410→重建→再次冪等；非作者結論 0 Critical／0 Major。接手者仍須獨立重現，另補正式容量、備份與變更窗檢查。
- **接手者尚未被授權的下一步**：不得因測試全綠就自行動正式環境。先建立正式專用 client／secret、量資料庫與備份容量、產生變更／回復步驟及 fresh 證據，交 Wilson／controller 確認後，才可在受控變更窗明示新版 tag；確認前只能做隔離驗證與文件／測試準備。
- **MedicationStatement 我已改**：前端仍是 Patient GET→BFF POST→MedicationStatement GET；後端新增 `medication-statement` module/controller，caller 不能自訂 status、subject、system、display、id 或 identifier。server 固定用有效本地主檔＋唯一 NHI canonical，conditional create 後以實際 id 再讀回；重整／第二分頁／併發重送會收斂同一筆 active。共享 Fake store 已補 identifier＋status＋tenant security 條件語意。
- **MedicationStatement 接手先做**：先讀本段 source/diff，重跑 backend 專屬 9、backend 全套、frontend 專屬 16、frontend 全套 325 與兩側 build。然後建立隔離 HAPI＋Keycloak 測試組合，驗 201 首建／200 重放／8 併發唯一、tenant A/B、patient-scope、缺 r/c scope、假碼、既有多筆 active 造成 412 時 fail-closed；不得直接操作現行 `ltcsng-hapi`。
- **MedicationStatement 誠實紅項**：正式 Keycloak provisioning 未落地；真 HAPI 建→讀與 deny／併發矩陣未跑；既有資料是否已有多筆 active 尚未盤點。因此接手者不得改寫為「完整用藥史已完成」，也不得自行部署。
- **MedicationStatement 非作者結論**：第五輪先抓到 create-only replay 洩漏既有紀錄的 1 Major，已改成 Patient.r＋MedicationStatement.r＋MedicationStatement.c 並加反例；delta 複審待最終回覆。真 HAPI 驗證債仍是黃色，不得當完成。
- **禁止**：不得重啟／切換現行 HAPI、不得讓 loader 讀 `bff.env`、不得用 admin claim 管理其他 CodeSystem／tenant partition、不得把藥袋影像送 Gemini、不得把 mock 健保碼寫 FHIR、不得輸出 secrets、不得夾入其他 writer 約 140 筆日期變更。
- **接手回報格式**：列實際讀取來源與版本、命令 exit、Critical/Major/Minor、未驗證項、實際改檔；先讓 Wilson／controller 看確認，再由接手者決定自己的下一步。
