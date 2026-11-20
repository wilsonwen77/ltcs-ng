# ltcs-ng 修改需求說明單（Change Requests）

> 📌 用途：把「第一波五模組＋意外模組＋Wave A（活動/申訴/報表）」收尾後**所有待辦問題**重新匯整成結構化施工單。接手 AI 照此逐條施工。
> 📅 2026-11-17 04:32 台北｜梳理者：NG0（唯讀規劃 session）。
> 🧭 配套：全局脈絡見 `docs/HANDOFF-ltcs-ng-autodev-20261117.md`；佈局見 `docs/AUTO-DEV-BLUEPRINT-20261117.md`。
> ✅ 交棒基線：main HEAD **cbfa65d**（Wave A 已接線驗收、工作樹乾淨、auto-dev HOLD）。
> ⚠️ 全套測試一律 `--maxWorkers=2`／`--runInBand`（flaky worker 非 bug）；commit 用 `git commit -F`（intent-gate 擋 heredoc）。

---

## 0. 優先與相依一覽
| CR | 標題 | 類型 | 紅線 | 優先 | 相依 |
|---|---|---|---|---|---|
| CR-01 | FHIR Task 樂觀鎖（並發 lost-update） | L（改共享基礎設施） | 否 | P1 | 無（但影響多 Task 模組） |
| CR-02 | stats-date 逗號-OR 統一修 | S | 否 | P1 | 無（A6 已示範修法） |
| CR-03 | 各模組測試 Minor 補強 | S | 否 | P2 | 無 |
| CR-04 | Wave-1 真機 per-module E2E | M | 否 | P2 | 需 docker stack |
| CR-05 | SPEC 凍結＋基線對齊 | M | 否 | P2 | 無 |
| CR-06 | G3 片語庫 | M | 否 | P2 | **卡信任儲存庫閘（待 Wilson）** |
| CR-07 | G4 照顧問題聯動骨架 | M | 否 | P2 | 同上 |
| CR-08 | 政府申報 adapter 內部轉換零件 | L（含紅線界線） | 部分 | P3 | 外送需 Wilson 逐案凍結 |

---

## CR-01　FHIR Task 樂觀鎖（並發 lost-update）
- **問題**：共享 `fhir-client` 的 `update()` 無條件寫入（無 If-Match／樂觀鎖）。兩請求同讀同一張 Task（如 received）→各自推進→後寫覆蓋前寫。**handover-task 已驗收基線、complaint、activity、incident Task 皆同模式。**
- **修改需求**：在共享 `fhir-client` 加 If-Match/ETag 樂觀鎖；各 Task 寫入點改成「讀帶 version→帶 If-Match 更新→衝突 409/重讀重試」。
- **範圍**：`backend/src/`（共享 fhir-client）＋各 Task 模組寫入點（handover-task/complaint/activity/incident…）。**單一 writer 改共享檔，不可與其他子包並行同檔。**
- **類型/紅線**：L（跨切面基礎設施）；非紅線。**Wilson 已裁＝A（列 follow-up，待前面收完再開專案凍結一個獨立任務做）。**
- **驗收**：並發測試（兩請求競態→後者 409 或正確合併、不 lost-update）＋mutation＋故意違規被擋；回歸既有 Task 模組綠。

## CR-02　stats-date 逗號-OR 統一修
- **問題**：`service-stats.ts:109`、`fall-stats.ts:103`、`appointment-stats.ts:101` 用 `date=ge..,lt..`（FHIR 逗號＝OR，匹配全部日期），非 AND。結果因台北月二次篩選**仍正確**，但搜尋語意錯＋效率/分頁風險。
- **修改需求**：monthRange 改回 `[lo, hi]` 陣列（`FhirQuery` 支援 `string[]`、`buildUrl` 序列化為重複參數＝AND，基礎設施已支援）。**A6 報表已照此修、可當範本。**
- **範圍**：上述三支 stats 檔＋對應 spec。
- **類型/紅線**：S；非紅線。**Wilson 已裁＝A（follow-up 便宜修）。**
- **驗收**：每支加「date 查詢送重複參數(AND)、非逗號」斷言；結果不變、語意正確。

## CR-03　各模組測試 Minor 補強
- **問題**：Codex 審留下的非阻擋 Minor——A6 `FakeFhirStore` 未實作 patient query filter（測試可觀測性）、A4 null/非物件/collection/transaction-response 型別雖擋但測試未逐項鎖、`\u0001` 對抗測鑑別力、med-admin 參數化覆蓋等。
- **修改需求**：補齊上述測試覆蓋，使「防線有、測試也逐項鎖」。
- **範圍**：對應各 `backend/test/*.spec.ts`＋（必要時）`FakeFhirStore`。
- **類型/紅線**：S；非紅線。
- **驗收**：新增測試能反證（故意違規→被擋），exit 0。

## CR-04　Wave-1 真機 per-module E2E
- **問題**：第一波五模組收尾走的是治理閉合＋`--runInBand` 單元/整合綠，**真機 per-module E2E 未跑**（避 Docker 牆）。
- **修改需求**：起 docker stack（HAPI＋IG output 143 檔＋drug master `master.ndjson` 54MB），逐模組跑真機 E2E。
- **範圍**：`backend/test/`（E2E）＋基礎設施；不改業務碼（除非 E2E 揪出真 bug）。
- **類型/紅線**：M；非紅線。**注意**：缺 IG output/drug master 會假失敗（容器環境非程式）。
- **驗收**：五模組真機 E2E 綠、附 log。

## CR-05　SPEC 凍結＋基線對齊
- **問題**：Wave A／Wave-1 完成但 SPEC 未凍結（`SPEC-BASELINE.md` 對齊未做）。
- **修改需求**：把已驗收模組的實作對齊/凍結進 `SPEC-BASELINE.md`＋`MODULE-MATRIX.md`，標 verified 與 commit。
- **範圍**：`docs/`（SPEC-BASELINE/MODULE-MATRIX）。
- **類型/紅線**：M（治理）；非紅線。
- **驗收**：鏡像表對齊、無漂移；MODULE-MATRIX 現況更新。

## CR-06　G3 片語庫
- **問題/需求**：主訴/理學/診斷/用藥範本（對映看診大師「常用處方集」），供現場省打字。
- **範圍**：`backend/src/phrase/**`＋對應前端＋test。
- **類型/紅線**：M；非紅線。**🔴 相依：卡 Wilson「信任儲存庫」閘——閘開才施工。**
- **驗收**：CRUD＋allow/deny＋租戶隔離；可套進服務紀錄/照護計畫。

## CR-07　G4 照顧問題聯動骨架
- **問題/需求**：**主路徑走「About Me＋CarePlan/Goal 目標連動」**；NANDA 降為護理之家選用子層（長照重生活照顧、非護理本位）。
- **範圍**：`backend/src/care-issue/**`＋test。
- **類型/紅線**：M；非紅線。**🔴 相依：同 CR-06 信任閘。**
- **驗收**：問題→目標→計畫連動測試；NANDA 為選用不強綁。

## CR-08　政府申報 adapter 內部轉換零件
- **問題/需求**：官方 `MOHW 支付審核 API 2.2.1`＋作業規範已下載（`scratchpad/gov-api/`）。先做**內部零件**：院內 `Claim`/服務紀錄→writeoff JSON 的**轉換/驗證/冪等（trans_no）/錯誤回寫**層。
- **範圍**：`backend/src/`（申報 adapter 內部層）＋test。
- **類型/紅線**：L。**🔴 紅線界線：對外 POST 到 `ltcpr.mohw.gov.tw/feeauditapi/writeoff` ＝對外送出、禁自動、須 Wilson 逐案凍結＋官方驗證作業通過。** 本 CR 只做內部轉換零件、不送出。
- **驗收**：FHIR→writeoff 映射單元測試（含 checksum 格式、冪等 trans_no、case_err 回寫）；對外送出路徑以守衛擋住（故意違規被擋）。
- **前置**：申報 API PDF 正本逐欄精讀（目前 pdftotext 有 CJK 掉字，正本在 scratchpad 待深讀）。

---

## 附錄 A：待 Wilson 決策（擋住哪些 CR）
| 事項 | 擋住 | 預設/建議 |
|---|---|---|
| 🟡 G3/G4「信任儲存庫」閘開了沒 | CR-06、CR-07 | 開了才做 |
| 🔴 各紅線匝道逐案凍結（申報外送/四包計價金額/薪資/意外通報③/正式 IdP/告警政策） | CR-08 外送段、未列入的紅線 | 逐案 Wilson |

## 附錄 B：已拍板、無需再改（勿動）
- 🟢 藥價＝A（保留＋硬守衛 `LTCS-REDLINE-NHI-PRICE-IN-BILLING`，已 4/4 綠）。
- 🟢 意外逐型別碼＝維持現狀（單一碼＋type component，避免破壞 fall/wound 契約）。
- 🟢 意外新類型（嗆咳/走失/衝突）已完成（併入 incident 612e217）。

## 附錄 C：已解決的問題（這幾輪踩過、已處理，僅備查）
- 兩 session 互等死結（已解）；jest 全套 flaky 高併發崩潰（改 --maxWorkers=2）；容器 44 敗＝環境缺 IG/drug master（非程式）；intent-gate heredoc（改 git commit -F）；worker receipt 浮報測數（控制者親驗抓到）；冪等指紋碰撞/注入＋無指紋未 fail-closed（已修）；Task 查詢 subject→patient（已修）。

---

# 第二批 CR（esis 真系統實爬缺口，2026-11-18）
> 來源：`research/REAL-SYSTEM-PARITY-dayCare-20261118.md`（登入真系統＋App 實爬）。**規格源一律用政府官方公開版（別自創）**；紅線(金額/支審送出/薪資)停匝道。
> ⚠️ 共同前置：**先下載政府公開正本**（衛福部「長照給付及支付基準」現行版、官方評估量表、照顧計畫 B/C 表、相關碼表）當規格源——見 CR-PRE。

## CR-PRE　下載政府公開正本（研究，非紅線，所有內容型 CR 的前置）
- 抓：長照給付及支付基準(AA/BA 碼+照顧組合+價格+適用)、照顧管理評估量表(ADL/IADL/SPMSQ/AD8/CMS)、BSRS-5/跌倒篩檢、照顧計畫 B/C 表、碼表(CMS/福利身份/障礙/原住民族)。釘**現行版本號**。落 `docs/research/gov-public/`。
- 驗收：正本存檔＋版本號＋逐碼/逐題摘要；**不臆造、缺則標待補**。

## CR-09　評估升級：逐題 QuestionnaireResponse ＋ 補 BSRS/跌倒風險
- 問題：我方 `assessment` 只存總分；缺 BSRS、跌倒風險篩檢。
- 需求：改 `QuestionnaireResponse` 逐題（用官方量表題目/選項），保留總分；新增 BSRS-5(含★自殺想法旗標)、跌倒篩檢(12項≥3高危)。SPMSQ 存教育程度。
- 範圍：`backend/src/assessment/**`＋前端＋test。切點仍 L(列 residual)。非紅線(結構)。

## CR-10　服務項目給付碼目錄 ＋ BA 碼照顧目標/計劃/評值主檔
- 需求：建「服務項目(給付碼 193)目錄」(自費/補助/預設時間)＋「BA 碼→照顧目標/執行計劃/評值」主檔(官方基準預設文字)。FHIR `ActivityDefinition`/`ChargeItemDefinition`＋`CarePlan.activity`。
- 範圍：`backend/src/`新模組(service-item/care-goal)＋test。**金額欄位紅線**(只放碼+預設文字+時間，價格停匝道)。

## CR-11　EVV 四段打卡＋GPS
- 需求：上車/機構簽到/機構簽退/下車 四時間戳＋GPS 座標，綁服務紀錄與排班。`Appointment`/`Encounter`+時間戳+geolocation extension。
- 範圍：`backend/src/`(擴 transport/service-record)＋前端＋test。非紅線。

## CR-12　服務紀錄＝一案一天單畫面全服務單＋17 現場紀錄 enum
- 需求：一個 `Encounter`(當日當案)掛多 `Observation`/`Procedure`；17 種現場紀錄 enum 值照 App 建 ValueSet(飲食/情緒/如廁/用藥/輔具/午休/喝水/刷牙/導尿管…)。
- 範圍：`backend/src/service-record/**`＋相關現場紀錄模組＋test。非紅線。

## CR-13　個案主檔深欄位
- 需求：主要+次要照顧者(22關係碼)/代理人/家系圖/生態圖/服務地址經緯度+里程/原住民16族/障礙程度/福利身份/CMS。Patient profile extension。
- 範圍：`backend/src/intake/**`＋Patient profile＋test。非紅線(去識別守紅線)。

## CR-14　公告/訊息管理
- 需求：系統公告/機構公告/訊息(`Communication`/自訂)。範圍 `backend/src/`新模組。非紅線。

## CR-15　片語庫 11 分類（＝CR-06 G3，併）
- 需求：照 esis 11 分類建(工作日誌/生理/心理/支持系統/問題界定/異動/結案/照顧目標/執行計劃/評值)。範圍 `backend/src/phrase/**`。**卡信任儲存庫閘**。

## CR-16　日照專屬小模組：交通車對齊/班級空間/電子章
- 需求：交通車(車輛/駕駛/路線/導航對齊 transport)、班級空間(ClassSpace)、電子章上傳。範圍 `backend/src/transport/**`＋新模組。非紅線。

## CR-17　意外事件單對齊 esis 法規骨架（增強既有 incident 模組）
- 來源：`research/REAL-SYSTEM-CRAWL-SUPPLEMENT-20261118.md`（真系統 `EmergencyAccidentReport.html` 唯讀實爬，子代理成果已親複驗）。
- 現況：我方 incident 模組（①②）已驗收（612e217/8835ad5），但只有「事件描述＋處理情形」，缺長照意外通報法規骨架欄位與官方 enum。
- 需求（純結構，非紅線）：
  1. 補欄位：評估人員*＋評估日期*、後續追蹤＋追蹤日期、原因分析、檢討改善、機構主管簽核（選擇人員器）。這組「分析／追蹤／簽核」是法定骨架，不可只留描述。
  2. 兩組獨立必填 enum：
     - 事件類別*（8＋其他）：藥物相關／管路／跌倒／照顧相關／不預期心跳停止／治安／公共意外／暴力衝突傷害＋其他(請說明)。選項定義文字照抄官方（見補充檔 §enum）。
     - 個案傷害嚴重程度*（6級）：死亡／重度／中度／輕度／無傷害／無法判定。含官方分級定義。
  3. FHIR 對映：事件類別/嚴重程度各建 ValueSet；分析/追蹤/簽核掛 incident 資源 extension 或關聯 `Communication`/`Practitioner` 簽核。
- 範圍：`backend/src/incident/**`（＋前端意外單畫面、＋test）。單一寫者；與 CR-09~16 寫者不重疊。
- 驗收：兩 enum 值域＋必填驗證＋故意違規被擋；簽核/追蹤欄位 round-trip；既有①②快捷捕捉層不回歸。切點 M（列 residual）。
- 待補（被單一登入頂掉，需 Wilson 先登出 App→重登後台，另起子代理續爬）：MonthACodeForecast／DSheet／督導×2／品質稽核／電訪面訪／統計×2／排班 grid／集團設定／服務項目 共 11 頁。

## 第二批紅線（逐案 Wilson）
- 支審送出 AICARE/QD110、A碼清冊、給付價格/金額、薪資計算、虛擬健保卡——停匝道，CR-08 申報 adapter 只做內部轉換零件。
