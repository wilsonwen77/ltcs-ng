# ltcsng-ocr-worker — 智能化 OCR 服務

> Lane-I（infra）。容器化 OCR worker（BullMQ 佇列/非同步，比照 infra Redis 7+AOF 可靠性模式）＋可插拔 `OcrClient` 介面。
> **狀態：真 Gemini adapter 已實作（Wilson 2026-10-26 授權，月費上限 US$20）；預設 `OCR_PROVIDER=stub`，金鑰由控制中樞注入後改 `gemini`。**

## 凍結意圖（child packet，只收窄）
1. ✅ 真 Gemini adapter 掛在既有可插拔介面（`src/ocr-client.ts`）後；stub 保留供測試/無金鑰 fallback。
2. ✅ 金鑰只從 env `GEMINI_API_KEY` 讀——不 hardcode、不入 repo、不印值；`.env`/`.env.*` 已被 root `.gitignore` 涵蓋。
3. ✅ 月度成本硬閘 US$20，用量持久化（Redis AOF）；達/超即 fail-closed（不外呼、拋 `OcrCostLimitError`），不靜默超支；保守估價寧早停。
4. ✅ 只走 Gemini（非中國）；`config.ts` 擋中國端點（Qwen/Paddle/aliyun/baidu… → fail-closed）。
5. ✅ 測試：allow（有金鑰+未超額→真 adapter，mock HTTP 不實扣）／deny+mutation（超 US$20→fail-closed、零外呼、錯誤碼 LTCS-OCR-003）／無金鑰→fail-closed 回 stub。
6. ✅ 金鑰實際供給由控制中樞處理；本服務只負責「讀 env + 上限閘 + adapter」。env 需求見下。

## 🔴 金流/金鑰紅線（Codex 大審 FAIL 後有界修，2026-10-26）
- **月度上限 US$20**：`OCR_MONTHLY_LIMIT_USD` 經 env 只能調**更低**、不得高於程式硬上限 `HARD_MONTHLY_CAP_USD=20`（M1）；估價有下限 `EST_FLOOR_USD`（不可趨零）。成本閘持久化於 Redis（`ocr:cost:YYYY-MM`）。
- **保守計費不退款（C2）**：付費呼叫以 `reserveOnce(jobId)` 冪等預留；一經計入**不退款**——transport 模糊失敗（可能已送達/計費）亦不退，推翻「失敗全退→重試靜默超支」。同 jobId 重試不重複扣。
- **金鑰（M2）**：只從 `GEMINI_API_KEY` env 讀；呼叫走 HTTP header `x-goog-api-key`，**URL 不含 key**；error 不攜帶含 URL 的 cause；不 log 金鑰值。
- **端點白名單（C1）**：origin 必須**完全等於** `https://generativelanguage.googleapis.com` 才放行；任何子字串/後綴偽裝（`...googleapis.com.evil.example`）/第三方/中國端點一律 fail-closed（LTCS-OCR-004）。
- 預設 `OCR_PROVIDER=stub`；要走真 API 需 `OCR_PROVIDER=gemini` + 有效 `GEMINI_API_KEY`。

## 環境變數（控制中樞/部署填）
| 變數 | 必填 | 預設 | 說明 |
|---|---|---|---|
| `GEMINI_API_KEY` | 走真 API 時必填 | （無） | Gemini 金鑰；放 `infra/.env`（已 gitignore）或 host env；**勿**寫進 yaml/repo |
| `OCR_PROVIDER` | 否 | `stub` | `stub`＝不外呼；`gemini`＝真 adapter（需金鑰） |
| `OCR_MONTHLY_LIMIT_USD` | 否 | `20` | 月度成本硬上限（USD） |
| `GEMINI_EST_COST_PER_CALL_USD` | 否 | `0.02` | 每次呼叫保守估價（寧高估早停） |
| `GEMINI_MODEL` | 否 | `gemini-1.5-flash` | Gemini 模型 |
| `GEMINI_API_BASE` | 否 | Google 官方 | 僅允許 Google；中國端點拒啟 |
| `REDIS_URL` | 否 | `redis://redis:6379` | BullMQ/成本閘持久化 |
| `OCR_QUEUE_NAME` | 否 | `ocr-jobs` | 佇列名 |
| `OCR_CONCURRENCY` | 否 | `2` | worker 併發 |

> 金鑰注入範例（控制中樞做）：於 `infra/.env` 加一行 `GEMINI_API_KEY=xxxx` 與 `OCR_PROVIDER=gemini`；compose 以 `${GEMINI_API_KEY:-}` 帶入。`infra/.env` 已被 root `.gitignore` 的 `.env` 規則忽略。

## 架構（比照 infra 可靠性模式）
```
enqueue ──> Redis(BullMQ, AOF) ──> ltcsng-ocr-worker
 queue "ocr-jobs"   (重啟不丟)      │ 取 job → 成本閘 reserve → OcrClient.recognize()
 job {jobId,tenant,source}          │ 成功→result；成本超限→fail-closed(不外呼)；失敗→retry+backoff
                                     └ 可插拔 client：stub | gemini(真, 成本閘守門)
```
- 可靠性：BullMQ `attempts:3` + 指數 backoff；`jobId` 去重冪等；成本/未配置錯誤標記 `UnrecoverableError`（不重試、不重複外呼）。
- 邊界：worker 無對外主機埠（純消費者）；內網 `redis:6379`；非 root 執行。

## 佇列契約
- Queue：`ocr-jobs`；Job：`{ jobId, tenant, source: OcrSource }`；Result：`OcrResult`（見 `src/ocr-client.ts`）。
- 錯誤碼：`LTCS-OCR-001` 未配置（fail-closed）／`-002` 辨識失敗（可 retry）／`-003` 成本上限（fail-closed）／`-004` 禁用端點。

## 目錄
```
src/ocr-client.ts            # 可插拔介面 + 型別 + 錯誤碼
src/config.ts                # env 讀取（金鑰不印值、擋中國端點）
src/cost-gate.ts             # 月度成本硬閘（InMemory 測試用 / Redis 持久化正式用）
src/clients/stub-ocr-client.ts  # 無金鑰 stub
src/clients/gemini.ts        # 真 Gemini adapter（金鑰+成本閘 fail-closed）
src/provider-factory.ts      # 依 config 選 client（無金鑰→降級 stub）
src/queue.ts / src/worker.ts / src/index.ts   # BullMQ 接線 + entrypoint
test/*.test.ts               # cost-gate / gemini / provider-factory（vitest）
Dockerfile / .dockerignore / .gitignore / package.json / tsconfig.json
```

## 建置/測試
```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run（allow/deny-mutation/無金鑰）
npm run build       # tsc → dist/
```

## NEW VECTOR / M3 最保守工程解（2026-10-26，第二輪有界修）
- **NEW VECTOR（真帳單≠固定估價）→** 每次呼叫預留＝**動態保守上界**（[pricing.ts](src/pricing.ts)：`(maxImageTokens+maxPromptTokens)×inputPrice + maxOutputTokens×outputPrice ×safetyFactor`，定價偏高於官方、再 ×2 安全係數＝高估不低估）；強制 `generationConfig.maxOutputTokens`；inline 圖片超 `OCR_MAX_IMAGE_BYTES`→fail-closed 退件（LTCS-OCR-006，reserve 前零外呼）。使 US$20 成**真實天花板**（累計預留≤20 ⇒ 真帳單≤20）。
- **M3（fsync 1s 窗）→** 成本帳本改用**獨立 redis 實例** `ocr-cost-redis`（`--appendfsync always`＝每寫 fsync 零遺失），與 BullMQ 共用 redis 隔離（不改共用設定、不拖累佇列效能）。

## 新增環境變數（NEW VECTOR）
| 變數 | 預設 | 說明 |
|---|---|---|
| `OCR_MAX_IMAGE_BYTES` | 7000000 | inline 圖片 base64 上限；超過 fail-closed |
| `OCR_MAX_OUTPUT_TOKENS` | 2048 | 強制最大輸出 token |
| `GEMINI_INPUT_USD_PER_1K` | 0.0002 | input 保守單價（高於官方） |
| `GEMINI_OUTPUT_USD_PER_1K` | 0.0008 | output 保守單價（高於官方） |
| `OCR_COST_SAFETY_FACTOR` | 2 | 估價安全係數 |
| `OCR_COST_REDIS_URL` | redis://ocr-cost-redis:6379 | 成本帳本專用 redis |

## 殘留／下一步
- 🟠 **真 Redis Lua 執行**（含 `ocr-cost-redis` always-fsync 的斷電耐久）待整合環境實測（本輪 mock 驗語義＋配置層保證）。
- 🟠 真 API 端到端（真金鑰實打 Gemini）待控制中樞喊 go 後受控小額驗證（本輪全 mock、零實扣）。
- 🟠 Minor（驗證債務）：`InMemoryCostGate.reserveOnce` 非並發原子（僅測試用，正式走 Redis Lua 原子）。
- 🟠 子題2（去識別＋報表 真 HAPI 整合驗證）前置＝p0b M3 收尾，未到、不含於本服務。
- compose 已加 `ltcsng-ocr-worker`＋`ocr-cost-redis`；未 `docker compose up`（待協調）。
