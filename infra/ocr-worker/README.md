# ltcsng-ocr-worker — 智能化 OCR 服務

> Lane-I（infra）。容器化 OCR worker（BullMQ 佇列/非同步，比照 infra Redis 7+AOF 可靠性模式）＋可插拔 `OcrClient` 介面。
> **狀態：2026-10-27 隱私紅線已取代舊影像授權。敏感藥袋／處方箋原圖不得送 Gemini；`OCR_PROVIDER=gemini` 目前固定以 `LTCS-OCR-007` 將工作標為不可重試失敗，不會回假 OCR 成功。BullMQ 只接受短效本機檔案 handle；OCR 原文寫入 AES-256-GCM 本機 artifact，不回傳到 Redis。**

## 凍結意圖（child packet，只收窄）
1. ✅ 舊 Gemini 影像 adapter 已在 factory 與 adapter 本體雙層封鎖；即使有金鑰或直接建構也零外呼。
2. ✅ 金鑰只從 env `GEMINI_API_KEY` 讀——不 hardcode、不入 repo、不印值；`.env`/`.env.*` 已被 root `.gitignore` 涵蓋。
3. ✅ 月度成本硬閘 US$20，用量持久化（Redis AOF）；達/超即 fail-closed（不外呼、拋 `OcrCostLimitError`），不靜默超支；保守估價寧早停。
4. 🟠 未來若建文字後處理 gateway，仍只允許 Gemini 官方端點；在本機 OCR、欄位去除與殘留檢核完成前不得啟用。
5. ✅ 測試：不論有無金鑰，`provider=gemini` 的影像工作皆以 `LTCS-OCR-007` fail-closed，網路與成本預留皆為 0；另保留成本閘的純單元測試供未來文字 gateway 使用。
6. ✅ 金鑰實際供給由控制中樞處理；本服務只負責「讀 env + 上限閘 + adapter」。env 需求見下。

## 🔴 金流/金鑰紅線（Codex 大審 FAIL 後有界修，2026-10-26）
- **月度上限 US$20**：`OCR_MONTHLY_LIMIT_USD` 經 env 只能調**更低**、不得高於程式硬上限 `HARD_MONTHLY_CAP_USD=20`（M1）；估價有下限 `EST_FLOOR_USD`（不可趨零）。成本閘持久化於 Redis（`ocr:cost:YYYY-MM`）。
- **保守計費不退款（C2）**：付費呼叫以 `reserveOnce(jobId)` 冪等預留；一經計入**不退款**——transport 模糊失敗（可能已送達/計費）亦不退，推翻「失敗全退→重試靜默超支」。同 jobId 重試不重複扣。
- **金鑰（M2）**：只從 `GEMINI_API_KEY` env 讀；呼叫走 HTTP header `x-goog-api-key`，**URL 不含 key**；error 不攜帶含 URL 的 cause；不 log 金鑰值。
- **端點白名單（C1）**：origin 必須**完全等於** `https://generativelanguage.googleapis.com` 才放行；任何子字串/後綴偽裝（`...googleapis.com.evil.example`）/第三方/中國端點一律 fail-closed（LTCS-OCR-004）。
- 預設 `OCR_PROVIDER=stub`；`OCR_PROVIDER=gemini` 目前代表「明確封鎖影像」，即使有金鑰也不會呼叫真 API。

## 環境變數（控制中樞/部署填）
| 變數 | 必填 | 預設 | 說明 |
|---|---|---|---|
| `GEMINI_API_KEY` | 否（目前影像路徑不用） | （無） | 預留給未來去識別文字 gateway；**勿**寫進 yaml/repo |
| `OCR_PROVIDER` | 否 | `stub` | `stub`＝本機測試；`gemini`＝影像固定封鎖（LTCS-OCR-007） |
| `OCR_MONTHLY_LIMIT_USD` | 否 | `20` | 月度成本硬上限（USD） |
| `GEMINI_EST_COST_PER_CALL_USD` | 否 | `0.02` | 每次呼叫保守估價（寧高估早停） |
| `GEMINI_MODEL` | 否 | `gemini-1.5-flash` | Gemini 模型 |
| `GEMINI_API_BASE` | 否 | Google 官方 | 僅允許 Google；中國端點拒啟 |
| `REDIS_URL` | 否 | `redis://redis:6379` | BullMQ/成本閘持久化 |
| `OCR_QUEUE_NAME` | 否 | `ocr-jobs` | 佇列名 |
| `OCR_CONCURRENCY` | 否 | `2` | worker 併發 |
| `OCR_ARTIFACT_DIR` | 否 | `/var/lib/ltcs-ocr/artifacts` | 加密 OCR artifact 目錄；只掛載本機短效 volume |
| `OCR_ARTIFACT_KEY` | **是** | （無） | base64 的 32-byte AES-256-GCM 金鑰；缺少即拒絕 worker 啟動，勿寫入 repo |
| `OCR_SOURCE_ROOT` | compose 預設 `/var/lib/ltcs-ocr/sources` | 本機來源根目錄 | 設定後 handle 只能由此掛載目錄內檔案產生；避免註冊 worker 可讀的任意路徑 |
| `OCR_SOURCE_REGISTRY_DIR` | compose 預設 `/var/lib/ltcs-ocr/source-registry` | handle registry | 只存 64hex handle 對應的 metadata（路徑/MIME/大小/TTL），不存影像或 OCR 全文 |

> 金鑰注入範例（控制中樞做）：於 `infra/.env` 加一行 `GEMINI_API_KEY=xxxx` 與 `OCR_PROVIDER=gemini`；compose 以 `${GEMINI_API_KEY:-}` 帶入。`infra/.env` 已被 root `.gitignore` 的 `.env` 規則忽略。

## 架構（比照 infra 可靠性模式）
```
enqueue ──> Redis(BullMQ, AOF) ──> ltcsng-ocr-worker
 queue "ocr-jobs"   (重啟不丟)      │ 取 job → OcrClient.recognize()
 job {jobId,tenant,source}          │ stub 可回測試結果；gemini 影像立即 LTCS-OCR-007、不可重試
                                     └ 可插拔 client：stub | gemini影像封鎖殼（成本閘前即拒、零外呼）
```
- 可靠性：BullMQ `attempts:3` + 指數 backoff；`jobId` 去重冪等；成本/未配置錯誤標記 `UnrecoverableError`（不重試、不重複外呼）。
- 邊界：worker 無對外主機埠（純消費者）；內網 `redis:6379`；非 root 執行。
- 部署接線：`ocrsources` 是上傳端與 worker 共用的來源 volume（worker 唯讀），`ocrsourceregistry` 另存 sidecar metadata；`LocalSourceHandleProducer.produce()` 產生實際 64hex handle，消費時 `parse()` 重新檢查檔案、大小、MIME 與 15 分鐘 TTL。Redis 只收到 handle/摘要。

## 佇列契約
- Queue：`ocr-jobs`；Job：`{ jobId, tenant, source: { kind: 'local-file', handle, mimeType, bytes, expiresAt } }`；Result：`OcrStoredResult`（只含 `textHandle`，見 `src/ocr-client.ts`）。base64/URI 會在入列前拒絕。
- 錯誤碼：`LTCS-OCR-001` 未配置（fail-closed）／`-002` 辨識失敗（可 retry）／`-003` 成本上限（fail-closed）／`-004` 禁用端點。

## 目錄
```
src/ocr-client.ts            # 可插拔介面 + 型別 + 錯誤碼
src/artifact-store.ts        # AES-256-GCM 短效原文 artifact；Redis 只保存 opaque handle
src/config.ts                # env 讀取（金鑰不印值、擋中國端點）
src/cost-gate.ts             # 月度成本硬閘（InMemory 測試用 / Redis 持久化正式用）
src/clients/stub-ocr-client.ts  # 無金鑰 stub
src/clients/gemini.ts        # 舊影像 adapter 相容殼；固定 LTCS-OCR-007、零外呼
src/provider-factory.ts      # stub 走本機測試；gemini 影像設定回封鎖 adapter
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

## OCR 模型配送（包進安裝包、客戶端不下載；Wilson 2026-11-04）

地端 OCR 語言模型（`chi_tra`+`eng`）**隨映像/安裝包配送，客戶端安裝後解壓即用、不下載**。

- **單一事實來源**：`models.manifest.json`（語言／檔名／bytes／sha256，對齊 `src/ocr/OCR-ENGINE-PROVENANCE.md` 與 compose `OCR_MODEL_SHA256`）。
- **建置前置（只在組裝安裝包的建置端跑一次）**：`npm run prepare:models` 把 `.ocr-models/<lang>.traineddata.gz` 備妥並 sha256 驗證。
  - 本機已有且 sha256 符 → 跳過（冪等、離線）。
  - air-gap 建置端：設 `OCR_MODELS_SRC_DIR=<已備妥 .gz 目錄>` → 複製＋驗（完全不連網）。
  - 否則自 manifest 來源一次性下載＋驗（僅建置端；**客戶端不會走這條**）。
- **烘進映像**：`Dockerfile` 以 `COPY .ocr-models` 把模型放進 `/app/.ocr-models`；缺模型即 **build 失敗**（不出貨無模型映像）。
- **執行期**：`OCR_MODEL_DIR=/app/.ocr-models` + `OCR_MODEL_SHA256` → `model-integrity` 再驗一次，純本機、不外連；缺/不符 fail-closed（LTCS-OCR-029/031）。
- **git 紀律**：`.gz`（壓縮）與 `.traineddata`（解壓 82MB）皆 **不入原始碼庫**（gitignore），只隨安裝包配送。
- **手機**：依 `docs/SPEC-offline-edge-node.md`，手機拍照經 LAN 交機構地端主機辨識，手機本身不需帶模型（原圖不出機構）。

## 保留的成本防線（2026-10-26 歷史實作；目前影像封鎖路徑不會進入）
- 若未來另案完成去識別文字 gateway，才可重用 [pricing.ts](src/pricing.ts) 與月上限成本閘；重新啟用前必須用當時官方定價重驗。現行 Gemini 影像工作在成本預留前就以 `LTCS-OCR-007` 拒絕，不能把下列成本邏輯解讀成影像 API 已開放。
- **歷史 NEW VECTOR 防線：** 每次呼叫預留採動態保守上界、輸出 token 上限與輸入大小上限；這是未來文字路徑的候選防線，不是目前可用功能。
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
| `PHARMACIST_STATUS_URL` | （compose 內網由 `ltcsng-bff:3001` 注入） | 地端 OCR 完成後回報最小 `needs-review` status；不含原文／fields |
| `OCR_LOCAL_AGENT_PORT` | 空（停用） | 設定後只在 `127.0.0.1` 啟動瀏覽器上傳 listener；正式部署須另設 token |
| `OCR_LOCAL_AGENT_TOKEN` | 空（停用） | 至少 24 字元的本機 agent token；不得放入公開前端 bundle |
| `OCR_LOCAL_AGENT_ALLOW_ORIGIN` | 空 | 選填，限制本機 agent CORS origin |

## 藥師瀏覽器→本機 agent 接線（部署前置）

前端 `VITE_OCR_LOCAL_AGENT_URL` 只應指向同一台工作站上的本機 agent（開發預設 `http://127.0.0.1:4317`）。瀏覽器以 `POST /v1/intake` 傳送原始影像／PDF 到本機 agent，並帶 `Content-Type` 與 `X-LTCS-Document-Type`；agent 必須在本機完成 `LocalSourceHandleProducer.produce()` 後，只把 opaque descriptor 入 BullMQ。BFF、Redis、Gemini 不得接收原始位元組。

正式接手前置：

先執行 `node scripts/ocr-local-agent-deployment-preflight.mjs`。檢查器只驗證 port、loopback CORS、token 長度、32-byte artifact key 與三個 volume 路徑，絕不輸出秘密；缺設定會 fail-closed。通過 preflight 不代表已部署或完成真機 E2E。

1. 實作／部署只綁 `127.0.0.1` 的 agent listener，加入 OS/工作站認證或一次性本機 token；不得把 token 編入公開前端 bundle。
2. 僅允許 `image/jpeg`、`image/png`、`image/webp`、`application/pdf`，大小 1–7MB；回應固定 `queued`、`externalProvider=blocked`、`fhirWrite=blocked-until-pharmacist-confirmation`。
3. 以本機端 CORS allowlist 限定 LTCS 前端 origin，並以真機拍照／處方箋／藥袋各跑一次；失敗時前端必須維持 fail-closed。
4. 接線完成後補 agent HTTP E2E 證據與部署 manifest；在此之前本模組只算「瀏覽器橋接已建、agent 尚未部署」。

## 殘留／下一步
- 🟠 **真 Redis Lua 執行**（含 `ocr-cost-redis` always-fsync 的斷電耐久）待整合環境實測（本輪 mock 驗語義＋配置層保證）。
- 🔴 Gemini 文字後處理 gateway 尚未實作；必須先完成本機 OCR、姓名/病人編號/身分證字號等欄位移除、殘留檢核與最小化文字契約，才可另案驗證。
- 🟡 本輪已完成 queue deny、加密 artifact、TTL janitor 與 Redis result 去原文；正式環境仍須由部署管理者產生 `OCR_ARTIFACT_KEY` 並做 volume 備份／權限驗證。
- 🟠 Minor（驗證債務）：`InMemoryCostGate.reserveOnce` 非並發原子（僅測試用，正式走 Redis Lua 原子）。
- 🟠 子題2（去識別＋報表 真 HAPI 整合驗證）前置＝p0b M3 收尾，未到、不含於本服務。
- compose 已加 `ltcsng-ocr-worker`＋`ocr-cost-redis`；未 `docker compose up`（待協調）。
