# esis 競品缺口 → 匝道申請包（新匝道凍結用草稿）

> 狀態：`PROPOSAL / draft`（非凍結、非施工授權）。由 Wilson 親口凍結後才成為可施工 intent。
> 來源 session：全域基線唯讀（GLOBAL_BASELINE / READ_ONLY）。本檔是「分析與規劃」產物，**不含任何程式、schema 或金額邏輯變更**。
> 建立：2026-11-13 台北。維護者：控制中樞（單一寫者）。
> 對照基線：`docs/evidence/original-parity-baseline-20261101.md`（238 模組）、`docs/SYSTEM-MAP.md`、`docs/FUNCTIONAL-DOMAIN-ROADMAP.md`。

---

## 0. 一句話

把「掃 esis 原始市調網站」查出的**所有缺口**（含金流、政府上傳），收斂成一份 Wilson 可逐項凍結的施工申請包。凍結哪幾條，就開哪幾條匝道；金流/上傳仍逐項紅線把關。

## 1. 範圍與非範圍

- **範圍**：我方 ltcs-ng 對照 esis 照管家（長照三子系統：居服/日照/住民）的能力缺口，加上掃站新發現。
- **非範圍（界外，僅記錄不納本匝道）**：esis 其他產品線（西醫看診大師、健保居家護理「居家大師」、藥局 POS、獸醫、檢驗 LIS、速算家 ERP）。這些是另一個市場，和長照是不同帳號、不同系統。對我方的意義見 §5。
- **紅線（不因本檔解除）**：真金額、健保/長照申報、政府 API 上傳、薪資、法定通報、schema 變更、正式部署——每一項都要 Wilson 逐項凍結＋官方碼表/API 到位才動工。

## 2. 缺口總表（esis 有、我方未開始或部分）

風險：🟢可逆小／🟡一般功能／🔴紅線（金流/申報/上傳/schema）。
建議匝道：每條是一個可獨立凍結的子任務。

| # | esis 能力（實查頁面） | 我方現況 | 缺口 | 風險 | 建議匝道（子任務） |
|---|---|---|---|---|---|
| G1 | 個別/團體督導紀錄（`forms/UserSingleInterview`：居服員×督導員、個督方式電訪/面談、個督目的） | 無 supervisor domain | 督導紀錄全缺 | 🟡 | R1：supervisor domain（個督/團督/排程），FHIR Encounter+Communication |
| G2 | ISP 個別化支持計畫（`liveCare/LiveCareISPF06`：主診斷/進度/F06 匯出） | careplan 有、ISP 專表無 | 住民 ISP 專用表單與匯出 | 🟡 | R2：ISP 表單＋F06 匯出（CarePlan profile 擴充，非 schema） |
| G3 | 片語庫（`liveCare/GroupPhrase`：~60 類範本句，訪視/生理/心理/支持系統/問題界定/目標/評值） | 無 | 範本句庫全缺 | 🟡 | R3：phrase-library（分類範本句，前端插入），**與語音助理同線** |
| G4 | 照顧問題聯動 NANDA 引擎（`liveCare/CareIssuesItemLink`：24 問題類、導因→鑑定特徵→目標→措施四層鏈） | 無 | 臨床知識引擎全缺 | 🟡 | R4：care-issue-linkage（NANDA 四層知識鏈），**正是「一次輸入自動跑」北極星引擎** |
| G5 | AI 照護計畫（`liveCare/AIUseLog`：功能=照護計畫＋系統儲值制） | 無 | AI 產照護計畫＋計費 | 🔴 | R5：AI 計畫生成（判讀踩無診斷紅線；計費踩金流紅線）→ **拆兩段：先非計費草稿，計費另案** |
| G6 | 活動報名（`dayCare/Activity`，10-30 後檔名漂移、404） | 無 | 日照活動報名/簽到 | 🟡 | R6：activity domain（報名/簽到/出席） |
| G7 | 申訴（`dayCare/CaseAppeal` 1552/1553，404 漂移） | complaint 部分 | 申訴流程 | 🟡 | R7：complaint/appeal 流程閉環 |
| G8 | 報表器（`liveCare/ReportBrowser`：6 類×~33 量表×狀態篩，跨住民） | service-stats 部分 | 跨住民報表引擎 | 🟡 | R8：report-builder（量表×狀態×跨個案） |
| G9 | 儀器自動寫入＋例外佇列（`dayCare/NoCaseMeasurement`：未自動寫入資料佇列） | device 有、自動寫入無 | 儀器資料自動落檔＋例外處理 | 🟡 | R9：device auto-ingest（**直接接 PQ2 醫材閘道**，見 §5） |
| G10 | 收費/金流（ChargeItem→真金額、銀行清冊匯出） | charge-item 僅草稿/格式驗證（B7🔴） | 真金額、對帳、銀行匯出 | 🔴 | R10：金流（分期，見 §4） |
| G11 | 政府上傳（支審系統上傳、臺南市長照上傳、QD110 下載） | 無（B8🔴） | 申報上傳/下載介接 | 🔴 | R11：政府介接（分期，見 §4） |

## 3. 分期總則（標準先行、紅線殿後）

1. **先開 🟡 群（R1–R4、R6–R9）**：純功能，可在 program-envelope 下逐模組自測/驗收，不碰紅線。R3/R4 優先（對準北極星＋語音助理）。
2. **🔴 群（R5 計費、R10 金流、R11 上傳）走獨立匝道**：每條單獨凍結 intent，官方碼表/API 到位前只做「非金額、非官方碼」草稿投影。
3. 每條匝道一個 writer、不重疊；R2/R4 若碰 careplan 檔要與現行 writer 協調序列化。

## 4. 金流 / 上傳「怎麼合法補」（🔴 四步 gate）

每一步都要 Wilson 逐項放行，前一步綠燈才進下一步：

| 步 | 內容 | 可做？ | gate |
|---|---|---|---|
| ①草稿層 | 非金額、非官方碼的資料結構與畫面投影 | ✅ 信封內可逆 | 自測 |
| ②官方碼表 | 導入官方健保/長照給付碼表、格式 XML | ⚠️ 需官方碼表到位 | Wilson 放行＋碼表來源 |
| ③真金額 | 實際金額計算、對帳、銀行清冊匯出 | 🔴 | Wilson 逐項紅線＋真實環境隔離 |
| ④政府上傳 | 支審/臺南市長照/QD110 真 API 上傳下載 | 🔴 | Wilson＋法規資格＋外部 API 憑證（Wilson 持有） |

> 原則：**存資料 OK、判讀/送出踩紅線**。R5 的 AI 判讀、R10 的真金額、R11 的真上傳，都停在 Wilson 手上。

## 5. 其他產品線對我方的意義（界外但有鉤子）

- **CALL ME 小幫手**（實查：LINE 官方帳號病患端，看診進度/門診時刻/預約掛號/到號通知/院所訊息；**非 AI**）→ 我方**完全沒有病患觸點**。這是**語音助理/家屬 App 線**的直接參照：esis 的病患觸點是 LINE 被動查詢，我方可做主動語音/推播，差異化點。
- **居家大師（健保居家護理申報）**（實查：收案→醫師訪視→護理計畫/問題→訪視紀錄→結案＋「病歷分析輸入」規則引擎）→ 和 R4 NANDA 引擎同一套「規則建議」思路；若未來跨足居家護理市場，這是現成藍本。
- **檢驗 LIS（ex003）**（實查：儀器連線/品管/資料上傳下載/接腎臟醫學系統）→ **坐實 PQ2 醫材接入標準的「檢驗/IVD 家族」（ASTM/LIS→LOINC→DiagnosticReport）**；esis 已在做儀器上傳，PQ2 §3 第 5 類有現實對標。R9 儀器自動寫入可直接對接 PQ2 閘道。
- **速算家 ERP / 藥局 POS / 獸醫** → 長照界外，僅庫存（我方有 inventory domain）有微弱重疊；薪資為紅線，不納。

## 6. 凍結 intent 草稿（Wilson 拍板用，貼進專案 `.claude/intent/` 前請校讀）

```yaml
intentId: esis-gap-closure-wave-1
intentMode: program-envelope          # 沿用現行 ltcs-ng envelope
projectId: ltcs-ng
canonicalRoot: D:/life/ltcs-ng
goal: 補齊 esis 照管家對照之長照功能缺口，先 🟡 群（督導/ISP/片語/NANDA/活動/申訴/報表/儀器自動寫入），🔴 群（AI計費/金流/上傳）走獨立子匝道逐項凍結。
acceptance:
  - R1–R4,R6–R9 各自：domain 自測綠＋前端入口＋真 HAPI 案例＋模組驗收審
  - R3/R4 優先交付（北極星「一次輸入自動跑」＋語音助理線）
nonGoals:
  - 本波不做真金額、真官方碼、真政府上傳、AI 臨床判讀、薪資
stopConditions:
  - 任一子任務碰 schema/金流/上傳/判讀 → 停、回 Wilson 逐項凍結
  - 官方碼表/政府 API 憑證未到位 → 🔴 群停在草稿層
risk: L
owner: 控制中樞（單一寫者）；🔴 群 owner = Wilson
exactScope:
  - backend/src/{supervisor,isp,phrase-library,care-issue-linkage,activity,complaint,report-builder,device-ingest}/**
  - frontend/src/**（對應入口）
  - docs/**（本檔與衍生計畫）
redLines:
  - R5 計費 / R10 金流 / R11 上傳 → 各自獨立 intent，不在本 envelope 自動施工
```

## 7. 殘留（🔴🟠）

- 🔴 **本檔不是施工、金流/上傳一行未動**：僅規劃。實際動工需 Wilson 凍結上方 intent＋（🔴 群）官方碼表/API。
- 🔴 **凍結 intent 要貼進 `.claude/intent/ACTIVE.md` 由專案綁定 session 執行**：本全域唯讀 session 不能施工，開工要在 ltcs-ng 專案 session。
- 🟠 **檢驗儀器型號清單未取得**：公開頁（frameset）榨不出，需登入照管家或業務型錄。
- 🟠 esis 10-30 後檔名漂移（Activity/CaseAppeal 404），模組仍在、路徑變，施工時以 getMenu2 為準。
- 🟡 esis 行銷頁效益描述無獨立佐證；R4/R5 的臨床知識庫內容須自家建/驗，標準只給欄位不給知識。

## 8. 本系統內部對照盤點（實讀 `backend/src`，2026-11-13）

母 session 唯讀實讀後，修正 §2 的現況欄，證據為實際 domain 檔：

| 缺口 | 內部實況（實讀） | 判定 |
|---|---|---|
| G1 督導 | 無 supervisor domain；`personnel`/`practitioner-role` 只有「居家服務督導人員」**法定職類**，不是督導紀錄 | 全新建 |
| G2 ISP | `careplan` 在，無專屬 isp 域；ISP 走 careplan profile 擴充即可 | **非新 schema** |
| G5 AI 計費 | 無 | 全新＋紅線 |
| G6 活動報名 | 無（`respite` 喘息是別的） | 全新建 |
| G7 申訴 | 無（`caregiver-support` 是別的） | 全新建 |
| G8 報表器 | 無 report-builder（`dashboard`/`appointment-stats` 非跨住民量表報表器） | 全新建 |
| G9 儀器 | `device`＋`assistive-device-registration`(新)在；缺「自動寫入例外佇列」 | 補佇列 |
| **G10 金流** | **已有唯讀基礎**：`charge-item`(草稿)、`charge-reference`(規範即時查詢**唯讀**)、`estimate`(月帳單**唯讀試算** `/billing/estimate`)、`claims` | **四步 gate 的①草稿層已部分落地且刻意唯讀，守住 B7 紅線**；真金額/對帳/銀行匯出(②③④)仍缺＝紅線 |
| G11 上傳 | 無 | 全新＋紅線 |

**新發現**：`backend/src` 有 SYSTEM-MAP §4 未列的域——`caregiver-support`、`assessment-self-evaluation`、`assistive-device-registration`、`pharmacist-workbench`、`respite`、`charge-reference`、`estimate`、`deid`。系統**比地圖記載更前進**，SYSTEM-MAP §4 需更新（🟠 殘留）。

> 關鍵結論：**G10 金流不是從零開始**——我方已把「規範查詢＋唯讀試算」這層合法地建好，正好是四步 gate 的第①步。開金流匝道時是「在唯讀地基上加真金額」，不是重建。

---
*作者：控制中樞（研究/規劃）· 凍結：待 Wilson 親口 · 本檔為提案，非寫入授權、非正式契約。*
