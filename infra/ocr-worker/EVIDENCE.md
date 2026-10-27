# OCR worker — Evidence & 殘留存證（凍結於 2026-10-26）

> 狀態：**conditional／凍結待裁**。QF-20 第 3 輪止損，不跑第 4 輪（控制中樞 2026-10-26 裁）。
> 本檔為成果與殘留存證；OCR 碼此後不動、不接真 API，待 Wilson 裁定（帳單側 budget＋docker secrets）後再議。

## 交付狀態
- 全程 **mock、服務未 `docker compose up`、零真實付費呼叫、零實扣費**。
- typecheck `tsc --noEmit` exit 0；vitest **34/34 綠（5 檔）** exit 0。
- 非作者 Codex 三輪審查：大審 FAIL→有界修→複審 FAIL→再修→三審 FAIL。

## 已閉（Codex 確認 fixed/verified）
| 項 | 內容 | 證據 |
|---|---|---|
| C1 | 端點白名單精確鎖 Google origin（擋後綴偽裝/第三方/中國端點） | config.ts `assertAllowedOrigin`；活證 evil/attacker/dashscope→LTCS-OCR-004 |
| C2 | 退款路徑移除、保守計費不退 | gemini.ts；活證 transport 模糊失敗→不退款 |
| M1 | 月上限 US$20 程式硬封頂（env 只能更低）、est 下限 | config.ts `HARD_MONTHLY_CAP_USD`；活證 limit 999→夾 20 |
| M2 | 金鑰走 header `x-goog-api-key`、URL 不含 key、error 不攜 cause | gemini.ts；活證 url 不含 KEY、header 帶 KEY |
| M4 | 冪等 key 帶 `tenant:jobId`、result 帶 tenant | gemini.ts/queue.ts；活證 兩租戶同名→各計 0.04 |

## 🔴 未閉殘留（Codex 第 3 輪 FAIL，凍結待裁）
- 2026-10-27 P0 修正：BullMQ 入列現在只接受嚴格白名單的 `local-file`（64 hex opaque handle、四種 MIME、15 分鐘內到期）並重建 payload；worker 消費時再次驗證期限與結果 metadata。OCR 原文寫入 AES-256-GCM artifact，returnvalue 只含可信 `textHandle`；讀取過期拒絕、janitor 每分鐘清理。fresh：35 tests、typecheck、build 全綠。正式 `OCR_ARTIFACT_KEY`／volume 權限與本機 OCR source handle 仍需部署驗證。
1. **🔴 Critical — 重試漏算真帳單**：queue `attempts:3`＋`OcrRecognitionError`(transport/HTTP 失敗)列可重試＋gemini 每次重試都外呼，但 `reserveOnce(tenant:jobId)` 第二次起冪等不扣→**同 job 最多 3 次外呼只扣 1 份**，推翻 US$20。
   - 修補方向（待裁，未做）：付費呼叫 `attempts=1`，或每次實際外呼各自 reserve（移除「已計費就不扣但仍外呼」）。
2. **🟠 Major — 定價未綁模型**：單價 env 可調低、模型任意；預設 `gemini-1.5-flash` 單價寫死 $0.20/$0.80×2。Codex 查證該模型已退役、現行 Gemini 3.8 Flash $0.75/$3.75（**我知識截止 2026-01、無法自證現價，待 Wilson 確認**）→真帳單可能遠超 20。
   - 修補方向：模型→最低單價安全表取 max、禁 env 調低、模型白名單。
3. **🟠 Major — 圖片 token 上界不可靠**：只限 base64 bytes，未解碼查寬高/未用 `media_resolution`；bytes 不保證 tile 數→6000 token 上界不可靠。
   - 修補方向：解碼限尺寸或指定 media_resolution 固定 token。
4. **🟠 Major 驗證債 — M3 真 Redis 未測**：獨立 `ocr-cost-redis`(`appendfsync always`)設計與接線正確（配置層），但 mock 未跑真 Lua、無重啟恢復實測、服務未起。
   - 修補方向：起真 redis 整合測試（Lua 原子＋斷電/重啟恢復）。
5. **🔴 金鑰暴露事件（紅線）**：Codex 唯讀審查跑 `docker compose config`（展開 `infra/.env` 的 `${GEMINI_API_KEY}`）時 key 被顯示在工具輸出。
   - 緩解：控制中樞已清空 `infra/.env` 的 key 值、`OCR_PROVIDER` 退回 stub；金鑰撤銷＋輪替＝Wilson（Google 帳戶）。
   - 設計修補（待裁）：金鑰改走 docker secrets／啟動注入，不經 compose 變數展開。
6. **Minor（驗證債）**：`InMemoryCostGate.reserveOnce` 非並發原子（僅測試用，正式走 Redis Lua）；`pricing.ts` 用四捨五入（嚴格「永不低估」宜改向上取整）。

## 成熟層方向（控制中樞判斷，待 Wilson）
app 層估價已近「打地鼠」；真正硬保證＝**Google Cloud 帳單側 budget/quota 綁這把 key**，app 估價僅次要防線。

## 檔案（本輪實際 targets）
`src/{pricing,config,cost-gate,provider-factory,queue,worker,index,ocr-client}.ts`、`src/clients/{stub-ocr-client,gemini}.ts`、`test/{pricing,gemini,cost-gate,provider-factory,redis-persistence}.test.ts`、`{package.json,tsconfig.json,Dockerfile,.dockerignore,.gitignore,README.md}`、`../docker-compose.yml`（ocr-worker＋ocr-cost-redis 區塊）。
