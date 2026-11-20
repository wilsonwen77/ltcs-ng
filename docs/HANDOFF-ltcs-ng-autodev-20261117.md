# ltcs-ng 自動開發交棒文件（給接手 AI）

> 📌 用途：Wilson 將把「調整與開發」交給另一個 AI。本文件是**自我完備的交棒包**——接手者不需本對話脈絡，讀本檔＋下列規格即可續作。
> 📅 梳理時間：2026-11-17 04:10 台北。梳理者：NG0（唯讀全域規劃 session）。
> 🧭 北極星（唯一裁準，`PROJECT-NORTHSTAR.md`）：**好用、便利、真實服務——一次輸入、自動跑完後續（申報/薪資/品質指標）**。禁軸數膨脹、禁對標當目標、禁憑空財務。

---

## 1. 專案一句話＋技術底盤
- **目標**：把常誠 esis「照管家」長照系統（居家 HomeCare／日照 DayCare／住宿 LiveCare 三子系統、238 模組）重建為 **FHIR-native、多租戶、好用便利**的系統。
- **技術棧**：FHIR-native NestJS 後端＋React Router 前端＋HAPI FHIR 上游；多租戶（HAPI partition＋token.tenant）；SMART on FHIR v2／Keycloak 授權（`SmartAuthGuard` 全域 fail-closed）。
- **Git 根**：`D:/life/ltcs-ng`；基準 commit `7b0c9232eedeeb0b6ee864207041c61e812058a7`；主線 `main`。
- **非臨床資源**：Basic+extension（6 Basic profile＋53 Extension）；IG lockRev3 8 包（r4.core/terminology/tw.gov.mohw.twcore/tw.iii.ltc#1.1.0 等）。

## 2. 授權底座（必讀，決定能做什麼）
- `.claude/intent/ACTIVE.md`＝**已凍結 program-envelope**（Wilson 2026-10-23 授權，到期 2026-12-31，maxConcurrency 6，controllerCanIssueChildPackets）。
- **Exact targets（可寫範圍）**：`backend/src/**`、`backend/test/**`、`frontend/src/**`、`frontend/test/**`、`prisma/schema.prisma`、`prisma/migrations/**`、`docs/**`、`scripts/**`、各 `package.json`/lockfile、`acceptance.*.manifest.json` 等。
- **不做清單（紅線，逐案回 Wilson、禁自動施工）**：不部署正式環境、不對外送出/發布、不用真人或正式客戶資料、不做破壞性 DB 動作；**金流/請款/四包計價/金額、政府申報外送、薪資、意外法定通報③外送、正式 IdP、告警政策**＝全紅線。不改全域 `~/.claude`、不改 ACTIVE.md 自身。
- **單一 writer**：一個檔案同一時窗只有一個 writer；共享整合檔（`app.module.ts`、`prisma/schema.prisma`、lockfile、索引）由控制者排單一 writer 時窗。

## 3. 現況盤點（已驗收 / 進行中 / 待審，含 commit）
> 驗收標準＝「控制者親跑測試綠（新鮮證據）＋Codex 非作者複審 PASS」雙證，缺一不算 verified。

| 單位 | 狀態 | commit | 證據 |
|---|---|---|---|
| 意外模組①②（快捷捕捉＋事件編排） | ✅ verified | 8835ad5 | 13/13＋Codex 兩輪（退修→PASS）；紅線③外送不做 |
| 第一波五模組收尾（用藥藥師台/菜單飲食醫囑/倉儲/照顧者支持/輔具） | ✅ 有條件完成 | deliveryCommit **cb691f9** | 主機 `--runInBand` 73 套件/939 測綠/0 敗；Codex 2 輪清 8 Major；藥價硬守衛落地 |
| A4 活動模組 | ✅ verified | 37d9ccd | 親跑 15/15＋Codex PASS |
| A5 申訴模組 | ✅ verified | 7970c5b→退修 | 親跑 14/14＋Codex PASS |
| A6 報表產生器（唯讀） | 🟡 **退修#1 修訖、待控制複驗＋Codex 複審** | 4088b8c | Lane-I `--maxWorkers=2` 19/19、tsc0；2 Major（date AND 查詢＋malformed 503）已修 |
| A4/A5/A6 接線 `app.module.ts`＋bootstrap-smoke＋整合驗收 | 🔴 **未做** | — | 控制者待三模組清零後單一窗口接線 |
| A1 意外新類型（嗆咳/走失/衝突） | ✅ 已完成（併入 incident） | 612e217 | 白名單已含三型、10/10 綠；刻意用單一碼＋type component |

## 4. 這一階段要開發的（範圍明確）
### 4.1 立即（收完 Wave A）
1. **A6 報表複驗收尾**：控制者親跑 report spec＋Codex 複審 2 Major 清零→標 verified。
2. **三模組接線**：單一窗口把 A4/A5/A6 接進 `app.module.ts`＋跑 bootstrap-smoke＋端到端整合驗收→commit 整合 deliveryCommit。
### 4.2 next（Wave B／其餘零件，非紅線，可並行 writer 互斥）
- Wave-1 真機 per-module E2E（需 docker stack）。
- G3 片語庫（`backend/src/phrase/**`）、G4 照顧問題聯動（`backend/src/care-issue/**`，**主路徑 About Me＋CarePlan/Goal，NANDA 降選用子層**）——**卡「信任儲存庫」閘，Wilson 未確認前不派**。
- 其餘佈局見 `docs/AUTO-DEV-BLUEPRINT-20261117.md`。
### 4.3 紅線匝道（每案 Wilson 逐案凍結，不入自動流）
- **政府申報上傳**：官方 `MOHW 支付審核 API 2.2.1`＋作業規範**已下載**（`scratchpad/gov-api/`，介面解析見 BLUEPRINT §3.1：`POST ltcpr.mohw.gov.tw/feeauditapi/writeoff`＋checksum＋A申報/B,C查詢/取消）。**可做 FHIR→writeoff 內部轉換/驗證零件；對外 POST 停匝道。**
- 四包計價/金額、薪資、意外通報③外送、正式 IdP、告警政策。

## 5. 規格與文件索引（接手必讀）
| 文件 | 內容 |
|---|---|
| `PROJECT-NORTHSTAR.md` | 北極星、禁止事項 |
| `.claude/intent/ACTIVE.md` | 凍結授權、Exact targets、不做清單、停損線 |
| `docs/WORKFLOW-11.md` | 專案工作法 overlay（規格錨點、並行上限、落地位置） |
| `docs/AUTO-DEV-BLUEPRINT-20261117.md` | 自動開發總佈局（三色盤點、Wave A/B/C、紅線匝道、申報 API 解析） |
| `docs/FUNCTIONAL-DOMAIN-ROADMAP.md` | 238→功能域波次藍圖 |
| `docs/MODULE-MATRIX.md` v2.4 | 逐模組現況矩陣 |
| `docs/SPEC-LTCS-MASTER-v3-20261114.md` | 主規格（意外模組/語音/子系統/缺口 G1-G11） |
| `docs/SPEC-SUBSYSTEMS-esis-family-20261114.md` | esis 子系統規格（手冊審查已納入） |
| `docs/research/LTC-MANUAL-CRAWL-FINDINGS-20261116.md` | 長照手冊研究結論 |
| `SPEC-BASELINE.md` | 規格基線（對齊比對用） |

## 6. 現有延續方式（怎麼接著跑，不打亂既有）
- **控制/派工模型**：一個「控制者」session 讀 ACTIVE.md→依 BLUEPRINT 派 writer 互斥子包給 worker→worker 交 result receipt→控制者**親複驗＋派 Codex 異質審**→退修回同一 writer→清零→單一窗口接線整合。
- **QF-18 審查閘**：模組功能完成＋自測綠後一次批次模組驗收審（Codex 非作者）；接主系統/交付時第二閘。**Critical/Major 未清零不得完成；同根因 3 輪未解停損回 Wilson。**
- **receipt 不照單全收**：控制者要親自重跑關鍵檢查（曾抓到 worker receipt 把「27 測」浮報，實際 14 測）。
- **既有 worker session**（可複用、別重開新的）：見本專案 linked sessions（w1-backend 後端/w2-frontend 前端/Lane-G/Lane-R/Lane-I 等）。接手 AI 若用自己的 agent，等價即可，但**務必守單一 writer**。

## 7. ⚠️ 技術注意事項（踩過的雷，務必遵守）
1. **全套測試會 flaky**：`npx jest` 一次跑 ~75 個 NestJS app 會因 worker 資源競爭偶發崩潰（**suite FAIL 但 0 個 test 斷言失敗、每次失敗 suite 不同、單獨跑全綠**）＝環境非程式。**全套一律 `--maxWorkers=2` 或 `--runInBand`**。
2. **commit 走 intent gate**：直接 heredoc 餵 commit message 會被 R-INTENT-GATE 擋，**改 `git commit -F <訊息檔>`**。
3. **冪等用共用 helper**：`backend/src/common/idempotency-fingerprint.ts`（完整內容指紋、同鍵不同內容→409＋穩定碼、同內容→200 真冪等）。**別重造**；server 預設時間欄位取客戶端原始值入指紋避免誤擋。
4. **FHIR Task 查詢參數用 `patient`（=Task.for），不是 `subject`**（R4 Task 無 subject；FakeFhirStore 會遮蔽、真 HAPI 回空）。handover-task 基線曾有此 bug。
5. **容器「44 敗」是環境**：缺 IG output（143 檔）＋drug master（`master.ndjson` 54MB）；主機檔齊→全綠。別當程式回歸。
6. **stats 日期查詢系統性 bug（第 2 系統性殘留）**：`service-stats.ts`/`fall-stats.ts`/`appointment-stats.ts` 用 `date=ge..,lt..` 逗號＝FHIR OR（匹配全部），非 AND。結果因台北月二次篩選仍正確、僅效率/分頁風險。**修法便宜**：`FhirQuery` 支援 `string[]`，`buildUrl` 會序列化成重複參數（`date=ge..&date=lt..`＝AND）；monthRange 改回 `[lo,hi]` 陣列即可。A6 已本地修，三舊 stats 模組列 follow-up。
7. **接線禁忌**：worker 子包**禁改共享 `app.module.ts`/`prisma/schema.prisma`/lockfile**；由控制者單一窗口序列化接線。

## 8. Wilson 決策狀態（已定／待定）
**已拍板（遵照，勿再問）**：
- 🟢 **藥品健保藥價＝A**：保留當臨床參考＋硬守衛（lint/測試禁請款/申報路徑引用它算帳；守衛穩定碼 `LTCS-REDLINE-NHI-PRICE-IN-BILLING`，已 4/4 綠含故意違規被擋）。
- 🟢 **FHIR 樂觀鎖＝A**：列平台級 follow-up，**Wave A/B 收完後**才開專案凍結一個「shared fhir-client 加 If-Match 樂觀鎖＋各 Task 模組（含 handover 基線）採用」L 任務。現在不插隊。
- 🟢 **意外逐型別專屬碼＝維持現狀**（單一碼＋type component，避免破壞 fall/wound 看板統計契約）；若要改需重審契約。
- 🟢 **stats-date 逗號-OR＝follow-up**（便宜、Wave A 收完統一修）。

**待 Wilson（不阻擋當前）**：
- 🟡 **G3/G4「信任儲存庫」閘**是否已開——開了才放行 A2 片語庫/A3 照顧問題。

## 9. 進度規劃（建議順序）
1. **收 Wave A**：A6 複驗清零→A4/A5/A6 接線 app.module.ts＋bootstrap-smoke＋整合驗收 commit（殘留記：樂觀鎖/stats-date/測試 Minor/真機 E2E/SPEC 未凍結）。
2. **Wave-1 真機 E2E**（docker stack）＋SPEC 凍結。
3. **G3/G4**（待信任閘）→其餘 Wave 零件（活動已做 A4、申訴 A5、報表 A6；續 G6/G7 等依 BLUEPRINT）。
4. **平台 follow-up**：stats-date 統一修（便宜）→FHIR 樂觀鎖專案（較大、Wilson A）。
5. **紅線匝道**：逐案 Wilson 凍結（申報 adapter 內部轉換零件可先做，外送停）。

## 10. 交棒當下的乾淨狀態（✅ 已達成、HOLD 生效，2026-11-17 04:21）
- **main HEAD＝`cbfa65d`**（feat(wave-a) 三模組接線整合＋驗收收尾）。
- **git 工作樹：無任何 auto-dev 未提交碼**（Wave A 全部 commit、無半截）。`git status --short` 剩餘全是 **docs/規劃檔**（與 Wave A 碼無關，接手 AI 自行決定去留）：`M docs/FUNCTIONAL-DOMAIN-ROADMAP.md`、`?? acceptance.manifest.incident.json`、`?? docs/AUTO-DEV-BLUEPRINT*/SPEC-*/research/*/HANDOFF*`。
- **A4/A5/A6 已接進 `app.module.ts`**（ActivityModule/ComplaintModule/ReportModule）＋**bootstrap-smoke 綠**（NestFactory 裝配不崩、`/activities` `/complaints` `/report` 正式路徑成立）＋tsc 0。
- **驗收證據**：A4 15/15(37d9ccd)、A5 14/14(667943a)、A6 19/19(4088b8c)——皆控制者親跑 `--maxWorkers=2`＋Codex 非作者審 PASS、Critical/Major 清零；收尾紀錄 `acceptance.manifest.wave-a.json`。
- **HOLD**：不再派新單位/子包，G3/G4/Wave B 暫停，worker 全閒置。A1 已完成（併入 incident）。
- **殘留（Wilson 裁 A＝follow-up）**：①FHIR Task 樂觀鎖（並發 lost-update） ②stats-date 逗號-OR（service/fall/appointment-stats 三模組，A6 已修）。細節在 `acceptance.manifest.wave-a.json` 的 residualDisposition＋`side-session-notes/wave-a-review-status-20261117.md`。
- **全套測試固定 `--runInBand`/`--maxWorkers=2`**（flaky worker 崩潰非 bug）。
- 全程未碰任何紅線。
