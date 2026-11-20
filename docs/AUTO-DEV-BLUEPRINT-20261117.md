# LTCS-NG 自動開發佈局（Auto-Dev Blueprint）

> 📌 類型：規劃（📋，本檔由**唯讀全域 session** 產出；真施工在專案綁定子 session）。日期：2026-11-17 台北。
> 🧭 北極星（唯一裁準，`PROJECT-NORTHSTAR.md`）：**好用、便利、真實服務——一次輸入、自動跑完後續（申報/薪資/品質指標）**。
> 🔑 授權底座：`.claude/intent/ACTIVE.md`（**已凍結 program-envelope**，Wilson 2026-10-23；maxConcurrency 6、controllerCanIssueChildPackets、到期 2026-12-31）。本佈局不改該檔、只在其 Exact targets 內排工。
> 📚 收斂既有：`FUNCTIONAL-DOMAIN-ROADMAP.md`（波次）＋`MODULE-MATRIX.md` v2.4＋`SPEC-LTCS-MASTER-v3`＋`SPEC-SUBSYSTEMS`＋本輪新料（意外①②驗收、3 手冊、**MOHW 申報 API 2.2.1**）。

## 0. 紅燈自檢（R30 反跑題，先過關）
| 紅燈 | 狀態 |
|---|---|
| 軸數膨脹 | ❌ 未犯。本佈局**只排序既有 238→功能域藍圖**，唯一「新」是意外模組(已設計)與申報 adapter(已在 Batch5、今取得官方規格)。 |
| 對標某公司當目標 | ❌ 未犯。FHIR/企業級/國際對照為 Wilson 親自拍板的 SOTA 訊號，非漂移。 |
| 憑空財務預估 | ❌ 未犯。金額/費率/申報全停匝道，待官方碼表＋Wilson。 |
| 最小編碼最多事 | ✅ 優先「複用既有資源＋一層入口」零件；紅線只做內部轉換層、對外送出停匝道。 |

## 1. 現況三色盤點（施工基線）
| 色 | 功能域 | 狀態 |
|---|---|---|
| 🟢 已建+已驗收 | P0 安全地基(SMART v2/多租戶/SmartAuthGuard fail-closed)、機構/人員六類/角色、評估量表 B3(34)、vital/fall/wound/restraint/排泄/水分/血糖/翻身/疫苗/過敏/問題清單、交班+看板、用藥 Tier1/eMAR 核心、dashboard/fall-stats/wound-stats、**意外模組①②（本輪 Codex 雙審＋13/13 綠驗收）** | 可當依賴 |
| 🟡 Wave1 收尾 | 用藥藥師工作台、菜單飲食醫囑、倉儲庫存、照顧者支持、輔具登記 | 需正式 deployment closure/E2E/final gate |
| 🟡 條件就緒 | 評估量表 36 分批、照護計畫/ISP/目標、排班派工交通 | 值域/官方 validator/衝突規則待補 |
| 🔴 匝道（待 Wilson＋官方） | 請款費率、**政府申報上傳**、薪資、意外法定通報③ | 見 §3 |

## 2. 自動開發佈局（波次 × 子 session，writer 互斥）
> 規則：同一檔案只有一個 writer；共享 schema/contract/lockfile/索引/整合檔由控制 session 排單一 writer 時窗；總並行 ≤ 6；同根因 3 輪未解即停損回報。

### Wave A ── 立即可並行（🟢 非紅線，目錄互斥，最多 6 子包）
| 子包 | 內容 | writer 目錄（互斥） | 驗收 |
|---|---|---|---|
| A1 意外新類型 | 嗆咳/走失/衝突 補 Observation 專屬碼＋白名單（**接續已驗收的 incident session，同檔單一 writer**） | `backend/src/incident/**` | 白名單硬擋/病人隔離/冪等/fail-closed＋Codex 複審 |
| A2 G3 片語庫 | 主訴/理學/診斷/用藥範本（對映看診大師「常用處方集」） | `backend/src/phrase/**`＋對應前端 | allow/deny/租戶隔離 |
| A3 G4 照顧問題聯動骨架 | **主路徑 About Me＋CarePlan/Goal 目標連動**；NANDA 降護理之家選用子層 | `backend/src/care-issue/**` | 連動測試、非紅線 |
| A4 G6 活動模組 | 活動排程/簽到/成效 | `backend/src/activity/**` | CRUD/租戶隔離 |
| A5 G7 申訴模組 | 申訴受理/流程/回覆 | `backend/src/complaint/**` | 狀態機/權限 |
| A6 G8 報表產生器(唯讀) | 可選欄位/月份邊界/匯出（來源可追溯） | `backend/src/report/**` | 來源追溯/匯出驗證 |

### Wave B ── Wave1 五模組正式交付收尾（🟡，整合驗收，接 A 後或低並行）
用藥藥師工作台 / 菜單飲食醫囑 / 倉儲庫存 / 照顧者支持 / 輔具登記 → 真機 E2E＋FHIR readback＋final gate＋module-acceptance 異質審。**路線圖既定「下一施工單位」**。

### Wave C ── 條件就緒（🟡，待前置）
排班派工交通（衝突檢查/人力規則）、照護計畫 ISP（profile 擴充非新 schema）、評估量表剩餘（值域＋官方 validator）。

## 3. 🔴 匝道清單（每案另凍結 L 意圖，不入自動流）
| 匝道 | 阻塞依賴 | 本輪進度 | 可先做的非紅線零件 |
|---|---|---|---|
| **政府申報上傳** | 官方 API 規格 | ✅ **已取得 MOHW「支付審核系統 API 2.2.1」(113/05/09)＋作業規範**（見 §3.1） | FHIR→writeoff **內部轉換/驗證層**（不含對外送出）可當零件 |
| 請款費率(G5/G10) | 官方四包計價碼表 | 唯讀 charge-reference 地基已建 | 格式驗證層 |
| 薪資 | 計算規則裁定 | — | 無（純紅線） |
| 意外法定通報③ | 官方通報規格/期限 | ①②已驗收、③停匝道 | 通報義務「判定＋徽章＋預填」可做，**對外送出停**（見 SPEC §3.2） |

### 3.1 ★ MOHW 申報 API 2.2.1 介面實況（已抓正本，Batch5 鑰匙）
- **端點**：`POST https://ltcpr.mohw.gov.tw/feeauditapi/writeoff`，`application/json`。
- **認證**：`checksum`(Base64, 依官方 checksumBase64 規則)＋`sourceSystem`(如 CS001)＋`rtnSeq`。
- **三功能**：A 申報/核銷(writeoff 上傳服務紀錄)；B/C 查詢(分案審核明細、`status`/`approve_cases_num`/`case_err_list_url`)；取消(`cancel_trans_no`)。
- **關鍵欄位**：`acc_num`(帳號) `city_cd`(縣市) `trans_no`/`last_trans_no` `amount` `case_no`(varchar30) `aa10_status` `case_svc_list_excel_url` `case_err_list_excel_url` `delete_exception_records` `webapi_process_info`。
- **FHIR→申報映射草案**：院內 `Claim`/服務紀錄(`Procedure`/`Encounter`)→ 轉 writeoff JSON → checksum → POST → 輪詢 B/C 取審核狀態 → 回寫 `case_err_list` 錯誤到個案。**冪等以 `trans_no` 控、重送不重複申報**。
- 🔴 **紅線界線**：轉換/驗證/冪等/錯誤回寫＝可做零件；**真正對 `ltcpr.mohw.gov.tw` 送出＝對外動作，須 Wilson 逐案凍結＋正式驗證作業(114/7/25 類)通過**。正本存 `scratchpad/gov-api/api-spec-2.2.1.pdf`＋`operating-rules.pdf`，正式施工前落專案 `docs/`。

## 4. 執行機制（program-envelope 自動流）
1. **控制 session**（專案綁定）依本佈局建 `qf-cross-session-task-packet.v1`，每包 allowed targets ⊆ ACTIVE.md Exact targets、writer 互斥、綁 acceptance/evidence/review。
2. 並行 ≤6；共享 `prisma/schema.prisma`、契約、lockfile、`app.module.ts` 等整合檔**單一 writer 時窗**。
3. 每子包：最小變更＋至少一相關新測試（allow/deny/dependency，L 另 mutation＋故意違規被擋）→ result receipt。
4. **審查閘（QF-18）**：模組功能完成＋自測綠後一次批次模組驗收審（Codex 異質、非作者）；接主系統/交付時第二閘。Critical/Major 修復後只複審受影響範圍；同根因 3 輪未解停損回報 Wilson。
5. 控制 session 親自重跑關鍵檢查＋整合，Critical/Major 未清零不得完成。

## 5. 本 session 邊界與啟動方式
- **本 session＝唯讀全域控制/規劃**：產出本佈局、抓料、寫規劃文件；**不在此寫碼**（intent gate 會擋）。
- **自動開發啟動＝開專案綁定子 session**：由其載入 ACTIVE.md（program-envelope）後，依 Wave A 派 writer 互斥子包、跑審查閘。
- **建議啟動單位**：先派 **Wave A 的 A2–A6（5 包，writer 全互斥，非紅線）** 並行＋A1 接續 incident writer；Wave B/C 依序。

## 6. 殘留（誠實）＋等 Wilson
- 🟢 API 規格正本已抓、介面已解析、映射草案已出；**非紅線零件（轉換/驗證層）可排入**。
- 🟠 API 正本 CJK 由 pdftotext 抽取、部分中文標籤掉字；**正式施工申報 adapter 前須對照 PDF 原圖逐欄校**（正本已存 scratchpad）。
- 🟠 `MODULE-MATRIX`/`SYSTEM-MAP` 新域(caregiver-support/respite/pharmacist-workbench) 待同步（§8 主規格已記）。
- 🔴 **申報對外送出、金流金額、薪資、意外通報③外送、schema 破壞性變更＝紅線**，每案 Wilson 逐案凍結，不入自動流。
- 🔴 G3/G4 曾卡「信任儲存庫」鈕；啟動前需確認該閘已開。

## 7. 一句話
既有波次藍圖＋本輪新料＝**可立即啟動的自動開發佈局**：Wave A 六包非紅線並行（writer 互斥）、Wave B 收尾、Wave C 條件就緒；申報等紅線拿到官方 API 但仍逐案回 Wilson。施工在專案綁定子 session，本檔只規劃。
