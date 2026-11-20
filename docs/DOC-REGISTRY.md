# 📇 長照 ltcs-ng — 文件登記與治理通知中樞（唯一索引）

> 建立：2026-10-26 台北 ｜ 維護：控制中樞（主控）｜ 北極星：好用便利真實服務
> **這是全專案文件的唯一真相來源索引，也是治理變更的通知中樞。**

---

## 🎯 本檔三用途（Wilson 2026-10-26 定）

**用途一 · 紀錄（記下來，不紊亂）**
把規格書、日誌、狀態、工作法的**正式路徑鎖成唯一清單**；一角色一正式檔，新增同類文件前先查本檔。搭配各檔自己的變更紀律（SPEC-BASELINE 記 `supersededBy`、PROGRESS 更新日誌 append-only、WORKFLOW-11 版本紀錄），達成可追溯、不出現兩份同角色文件。

**用途二 · 發通知給其他 Session，統一遵守（對齊，不各做各的）**
多條 lane 各自獨立運作、彼此不會自動看到別人讀到的新規矩，全域政策與開著的 Session 也不會熱載入；若不主動通知就會「有人用舊規矩、有人用新規矩」＝方向分岔、返工。故當工作法、規格書、路徑或政策有變動，**控制中樞負責一次廣播**給全部 lane，要求回頭讀最新版後**於下一次接工或安全交接點對齊（不中斷正在跑的工作）**。本檔同時是**唯一索引＋廣播紀錄**：各 lane 接新工時必先讀本檔與 WORKFLOW-11，不得沿用舊政策。程序見下方「§變更廣播程序」。`D:/life/CHANGE-BROADCAST-PROTOCOL.md` 是離線／跨機可攜模板，不是本專案第二份活躍規則。

**用途三 · 憲法主層修改的通知（上游變了，專案要知道並對齊）**
「憲法主層」＝全域政策核心（`C:/Users/Administrator/.claude/HIGHEST-CONSTITUTION.md` 與全域 `CLAUDE.md`／`TASK-RULE-MAP.md`）。它只由 **Wilson 拍板（L 級）**；獲 Wilson 明示授權的治理施工者依 QF-20 完成備份、diff、結構驗證、政策編譯與收據。一旦變動，**不會自動熱載入到進行中的 Session**，故須在本檔「§憲法主層變更通知」登記一筆，並由控制中樞廣播給各 lane、在安全交接點對齊。機制見下方。

---

## 一、規格書（定義「要做什麼」；方向對齊基準）

| 角色 | 正式路徑 | 性質與紀律 |
|---|---|---|
| 核心目的／北極星 | `D:/life/ltcs-ng/PROJECT-NORTHSTAR.md` | 好用便利真實服務；拍板 2026-10-22 |
| 聯合開發規格基線 | `D:/life/ltcs-ng/SPEC-BASELINE.md` | **活檔**：每輪有規格/決策變動即更新並記 `supersededBy`（Wilson 2026-10-22）。非凍結。 |
| 模組對照表 | `D:/life/ltcs-ng/docs/MODULE-MATRIX.md` | 哪個模組對哪些 FHIR 資源；產出 2026-10-23 |
| 現行系統地圖 | `D:/life/ltcs-ng/docs/SYSTEM-MAP.md` | **唯一現行交叉地圖**：角色／UI 路由／backend domain／FHIR／批次／狀態／證據／owner；以舊 238 模組盤點與 MODULE-MATRIX 為來源，不取代兩者 |
| 原始採樣差異基線 | `D:/life/ltcs-ng/docs/evidence/original-parity-baseline-20261101.md` | 逐筆 238 模組對照；保守狀態、證據與 owner，供三條垂直流程施工與其他 AI 接手 |
| 原始規格流程設計 | `D:/life/ltcs-ng/docs/superpowers/specs/2026-11-01-original-parity-and-flow-design.md` | 以原始 inventory 為基準的三條垂直流程與 UX 成功條件 |
| 原始規格流程施工計畫 | `D:/life/ltcs-ng/docs/superpowers/plans/2026-11-01-original-parity-and-flow-plan.md` | Task 1–4 執行順序、紅線與審查焦點 |
| 藥品子系統 SPEC | `D:/life/ltcs-ng/docs/SPEC-medication-subsystem.md` | 用藥史／快選／仿單／衛教；原圖地端 OCR、去識別文字才可選配 Gemini、健保 VPN 功能定義（2026-10-27 最新邊界） |
| 藥品接管問題台帳 | `D:/life/ltcs-ng/docs/MEDICATION-RESCUE-LEDGER-20261027.md` | P0/P1/P2 問題、已修證據、阻擋與逐項驗收門檻；不得作為已交付證明 |
| 藥品研究記錄 | `D:/life/ltcs-ng/docs/research/MEDICATION-RESEARCH.md` | 藥品所有研究事實彙整（供 SPEC 索引）；research/ 為研究記錄區 |
| 政府規劃缺口彙整研究 | `D:/life/ltcs-ng/docs/research/GOV-PLANNING-GAP-RESEARCH-20261101.md` | 2026-11-01 四條平行研究：人員六類／四包錢計價／長照3.0＋申報介接／評鑑＋服務類型＋喘息輔具照顧者；含官方來源＋生效日鎖定＋紅線旗標；SPEC-BASELINE v2.4 依據 |
| 機構地端節點 SPEC | `D:/life/ltcs-ng/docs/SPEC-offline-edge-node.md` | 離線續用+地端 OCR 分流+同步+硬體+資安（2026-10-27，實作路線待 Tamanu 評估） |
| 地端節點研究記錄 | `D:/life/ltcs-ng/docs/research/OFFLINE-EDGE-NODE-RESEARCH.md` | Tamanu/offline-first/FHIR ETag/硬體/資安研究彙整 |
| UI 視覺資產總索引 | `D:/life/ltcs-ng/docs/ui-mockups/README.md` | 全部 UI 視覺參考唯一索引：人體模型圖（figures 6 張 3D/解剖/扁平粉藍男女）＋八系統面板參考（references）＋HTML 原型（html 4 份：care-dashboard／resident-detail／粉藍儀表板桌面＋手機）。非實作程式、不被 build 引用；bodyHub 依此實作 |

## 二、日誌與進度（自動記錄「做了什麼」）

| 角色 | 正式路徑 | 性質 |
|---|---|---|
| 進度板＋更新日誌 | `D:/life/ltcs-ng/docs/PROGRESS.md` | 控制中樞單一寫者；`## 更新日誌（每輪一行）`＝做工日誌（append-only，每輪收尾加一行）。 |
| 即時工作狀態板 | `D:/life/ltcs-ng/STATUS.md` | 手機可開；六條 lane 現況；每次派工/完成/暫停刷新時間戳。 |
| 全域工作法（11 條正文） | `C:/Users/Administrator/.claude/skills/qf-development-standard/references/standard.md` §0 | **唯一全域正式版**；所有專案共用。 |
| `ltcs-ng` 工作法補充 | `D:/life/ltcs-ng/docs/WORKFLOW-11.md` | **唯一專案 overlay**；只放三份規格錨點、並行上限、落地位置與領域紅線；PROGRESS 只放摘要＋指標。 |

## 三、治理與授權（不可當業務任務）

| 角色 | 正式路徑 |
|---|---|
| 憲法主層（全域） | `C:/Users/Administrator/.claude/HIGHEST-CONSTITUTION.md`、全域 `CLAUDE.md`、`TASK-RULE-MAP.md` |
| 專案授權意圖 | `D:/life/ltcs-ng/.claude/intent/ACTIVE.md` |
| 連續 program-envelope | `D:/life/ltcs-ng/.claude/intent/PROGRAM-CONTINUOUS-20261023.md` |
| 專案 adapter（Codex/Claude 入口） | `D:/life/ltcs-ng/AGENTS.md`（`CLAUDE.md` 僅 `@AGENTS.md`） |

---

## §變更廣播程序（用途二）

1. 控制中樞更新正式檔（規格書／WORKFLOW-11／本登記）並在對應檔記變更。
2. 在下方「§通知紀錄」加一行：日期、改了什麼、影響哪些 lane。
3. 用 SendMessage 廣播各 lane：「政策/規格已更新，請讀 DOC-REGISTRY＋WORKFLOW-11 最新版後再續工」。
4. 各 lane 於**下一次接工或安全交接點**確認已讀、對齊；不中斷正在跑的工作。

## §憲法主層變更通知（用途三）

1. 憲法主層只由 Wilson 拍板（L 級）；施工依 QF-20 授權與驗證程序。控制中樞偵知變更後，在「§通知紀錄」登記：版本/hash、變更摘要、對專案的影響。
2. 既有 Session **不熱載入**；控制中樞廣播並要求各 lane 在安全交接點重載對齊（不重啟進行中工作）。
3. 若變更牴觸專案現行做法，控制中樞先停相關施工、回報 Wilson 裁定，再續。

## §通知紀錄（append-only）

- 2026-11-01 `ORIGINAL-PARITY-FLOW-PLAN-20261101`（Wilson 同意新規劃並要求執行）：新增原始採樣差異設計與施工計畫；Task 1 已逐筆建立 238 模組基線，三條垂直流程作為後續施工入口。影響控制中樞、frontend/backend/FHIR lanes 與所有接手 AI；接工前必讀差異基線、設計規格、施工計畫，不得把部分完成標綠。紅線：官方健保碼、金額、政府申報、薪資、通報仍停等 Wilson＋官方正本。
- 2026-11-01 `TASK2-INTAKE-ASSESSMENT-CONTEXT-20261101`：入案成功導向評估頁，透過受控 React Router state 帶入 CMS／身障 enum；新增評估頁白名單驗證與前端回歸測試，commit `8bdf406`。不包含 FHIR 落地或真 HAPI readback；後續接手不得把總 Barthel 分數轉成細項。
- 2026-11-01 `TASK2-ASSESSMENT-CAREPLAN-NAV-20261101`：評估成功後接續 `/careplan`，僅傳遞完成旗標；新增回歸測試，commit `4c53ff9`。失敗不導頁；尚未涵蓋排班與真 HAPI readback。
- 2026-11-01 `TASK2-CAREPLAN-SCHEDULE-NAV-20261101`：照護計畫成功後接續 `/schedule`，僅傳遞完成旗標；新增回歸測試，commit `350e9d7`。不代表排班已落地或 HAPI 已驗收。
- 2026-11-01 `TASK3-SCHEDULE-SERVICE-RECORD-NAV-20261101`：排班成功後接續 `/service-records`，僅傳遞完成旗標；新增回歸測試，commit `c2447f6`。給藥、交班、品質統計與真 HAPI readback仍待後續施工。
- 2026-11-01 `TASK3-SERVICE-HANDOVER-NAV-20261101`：服務紀錄成功後提供明確「繼續交班」按鈕導向 `/handovers`，保留追加多筆紀錄能力；只傳遞 `serviceRecordCompleted=true`，新增頁面回歸測試，前端 504/504、typecheck 通過。交班後續模組與真 HAPI readback仍待施工。
- 2026-11-01 `PHARMACIST-WORKBENCH-CSV-PHOTO-20261101`：新增藥師工作台設計／施工計畫與 `/pharmacy-workbench` 雙模式 UI；紙本拍照入口與 CSV 安全預覽／匯出完成，原圖不上雲、未確認不寫 FHIR。commit `3e87bca`；後續接手必讀 `docs/superpowers/specs/2026-11-01-pharmacist-workbench-design.md` 與對應 plan，先完成地端 OCR handle、後端批次 CSV 與正式主檔查碼，再接健保 VPN 或申報。
- 2026-11-01 `PHARMACIST-CSV-BACKEND-PREVIEW-20261101`：新增受 SMART scope 保護的 `POST /pharmacy-workbench/csv/preview`；機構層藥品讀取可預覽，病人層拒絕，個資／欄數／未註冊藥碼 fail-closed，絕不寫 FHIR。backend 3/3、lint/build 通過；後續接手不得在正式藥品主檔未注入前放行藥碼列。
- 2026-11-01 `PHARMACIST-BATCH6-MODULE-CONSOLIDATION-20261101`：治理修正通知：藥師工作台相關成果統一歸入 MODULE-MATRIX Batch 6 Medication；既有 UI／CSV 預覽標為 scaffold，必須與正式藥品主檔、地端 OCR、FHIR 用藥閉環及 readback 一起驗收後才可標綠。後續施工依 pharmacist-workbench plan 的 foundation→OCR→FHIR closure→module acceptance 順序。
- 2026-11-01 `DASHBOARD-CODE-OR-FIX-20261101`：修正 FakeFhirStore 的 FHIR `code` 逗號 OR 查詢語意，恢復 Dashboard 聚合測試的正確資料；commit `d7a2641`。僅測試替身，不改正式 HAPI 行為。
- 2026-10-26 建立本中樞；工作法落 WORKFLOW-11、修 PROGRESS 舊政策矛盾、路徑統一登記。待：AGENTS.md 指標（L 閘，待 Wilson 授權）。
- 2026-10-26 `QF-WORKFLOW-11-UNIFICATION-20261026`：Wilson 授權把 11 條與變更廣播升為全域＋各專案統一工作法；kernel=`qf-v8.1.0`，SHA-256=`0957ca1b58b6840eebef2ccfbd9d7ba9fc89e6c2ccb6e8e99906e6b7544bf884`。本專案 `AGENTS.md` 已接 `DOC-REGISTRY.md`＋`WORKFLOW-11.md`；各 lane 在下一次接工／安全交接點重載，不中斷現行工作。
- 2026-10-26 `QF-WORKFLOW-11-UNIFICATION-20261026` R2：依非作者審查消除審查深度、QF-17 自動修補、Session 重試與 PROGRESS 舊三時機殘響；kernel 仍為 `qf-v8.1.0`，新 SHA-256=`f8675d1a229d96c5d0b1dbeefe605b1b6508b1b2f232f7758998e41460252767`。前一行 hash 保留作歷史，不再代表現行內容。
- 2026-10-26 `QF-REPOSITORY-DURABILITY-20261026`：全域新增 QF-05a 與雙閘門 repository durability 檢查；本專案 Git 根=`D:/life/ltcs-ng`、首次基準=`7b0c9232eedeeb0b6ee864207041c61e812058a7`。後續 M/L 模組必須先過版本庫預檢，驗收後以明確路徑 commit；現存 `STATUS.md`、`docs/PROGRESS.md` 變更屬其他 writer，本次保留且不混入提交。各 lane 在下一次接工／安全交接點重載。
- 2026-10-27 `MEDICATION-RESCUE-20261027`：健保藥碼 canonical 統一、mock 正式綁碼阻擋、藥品 API／前端路由接線；OCR 邊界更新為「原圖地端、本機去識別、通過檢核的最小文字才可送 Gemini」。影響 backend／frontend／FHIR-IG／OCR lane；既有 Session 於安全交接點重讀 v2.2 與藥品 SPEC。
- 2026-10-27 `MEDICATION-TERMINOLOGY-LOADER-20261027`：現行 HAPI URL partition 下，國家健保藥碼採邏輯單一、實體逐租戶同版鏡像；新增受控 profile-only loader 與 fail-closed 驗收規則。影響 infra／backend medication／FHIR-IG lane；現行 HAPI 尚未執行載入。
- 2026-10-27 `MEDICATION-TERMINOLOGY-GLOBAL-CORRECTION-20261027`：隔離 HAPI 以 `HAPI-1318` 證明 CodeSystem 不可分區，上一行「逐租戶鏡像」已被否決；現行決策改為 DEFAULT/global 唯一資產＋專用 terminology-admin 維護身分。Claude／其他 AI 接手前置、已改內容、活證與禁止事項已記入藥品接管台帳及 loader README；既有 Session 下一安全點須重讀。
- 2026-10-27 `MEDICATION-TERMINOLOGY-GLOBAL-E2E-20261027`：隔離三件組閉合 `/DEFAULT` global 首載／冪等／租戶讀驗碼與寫拒絕／故意失敗回復；新增 410 tombstone、空 FHIR primitive 與容量注意事項。這是隔離證據，不授權切換現行 HAPI；接手 AI 須先獨立重現。
- 2026-10-27 `MEDICATION-TERMINOLOGY-BOUNDARY-HARDENING-20261027`：非作者審查後把術語豁免鎖到 DEFAULT＋固定 NHI CodeSystem，loader 改專用 secret env，compose 新 HAPI image 改為變更窗明示、預設維持舊版；既有 Session 下一安全點重讀。
- 2026-10-28 `WORKFLOW-11-DEPLOY-REAFFIRM-20261028`（Wilson 2026-10-28 指示「新工作法佈置＋修改專案 MD」）：核對 `D:/life/WORKFLOW-11-PORTABLE.md` v1.2 與 `D:/life/CHANGE-BROADCAST-PROTOCOL.md` v1.1＝本專案 `docs/WORKFLOW-11.md`(v1.2)＋專案 adapter 入口檔（統一節奏／兩段式審／program-envelope）＋本登記已同內容佈置完成、無需改寫（QF-20 避免政策堆積）。本輪動作＝向全部 lane 廣播重新對齊並記本筆；6 條 lane 已廣播，p0／p0b／Lane-R／Lane-I 已回確認對齊、Lane-G 待 D 收尾對齊、Lane-F 離線待重連。既有 Session 於下一次接工或安全交接點重讀本登記與工作法檔。附記：本輪一度以 git checkout 誤還原 rescue 批次未提交的 2026-10-27 五筆通知紀錄，已由本輪備份復原並一併提交保存（QF-05 教訓：還原前先確認無他 writer 未提交內容）。
- 2026-10-28 `SPEC-BASELINE-v2.3-20261028`：本輪多項規格級變動已寫入 SPEC-BASELINE v2.3 與 MODULE-MATRIX——①開藥分 Tier1 用藥護理(護理/藥師,已建)/Tier2 醫師 HCA 簽章處方(L 紅線,未做)；②臨床電子簽核未開發；③機構人員「證照三類」**更正為官方 4 類**硬擋，照管師=外部參照，機構內部員工模組已建(personnel,jest 8/8)；④給付金流(申報/請款)=獨立 L 級紅線模組,未動工；⑤整合退修 5 項全收斂、#3 ValueSet 載入器補齊(dormant)並隔離實證通過(實際載入現行 HAPI=紅線待 Wilson)。新增研究檔 research/MEDICATION-ORDERING-LTC、LTC-PERSONNEL-CATEGORIES、CARE-MANAGER-SCOPE。影響 backend(medication-request/personnel)、frontend(medication)、infra(terminology-loader/hapi-interceptors)。既有 Session 下一安全交接點重讀 v2.3。
- 2026-10-28 `MODULES-SERVICE-RECORD-EMAR-20261028`：續建兩個機構日常模組——①服務紀錄(service-record，Procedure，M，活動白名單硬擋，jest 11/11)②給藥 eMAR(medication-administration，MedicationAdministration，**L 用藥安全**，綁醫囑＋伺服器驗五對「對人+對藥」不符即擋＋not-done 必附原因，jest 7/7)。人員模組(personnel)前端亦已建(選單/頁面)。矩陣對應行已標已建。增強待批：給藥掃碼/電子簽核/管制藥盤點。影響 backend(service-record/medication-administration/personnel)、frontend(personnel)。
- 2026-10-29 `ALLERGY-MEDADMIN-WARNING-20261029`：過敏→給藥畫面安全警示（純前端，無後端變更）——給藥核對頁（CaseMedicationAdminPage）頂部載入該住民藥物類過敏，以紅字非阻斷式提醒護理師（高風險排前）。新增純函式 `medicationAllergyNames`（只取 medication 類、high 排前）＋vitest 5（allergy 測試區）。前端全量 415 passed、tsc 0；後端未動。屬非阻斷提醒（不自動擋藥，因過敏原自由文字與 NHI 碼無結構對映，硬擋易誤判）；結構化碼對映自動攔截為後續增強。影響 frontend(allergy api、CaseMedicationAdminPage、i18n)。
- 2026-10-29 `CLINICAL-SUMMARY-CARD-20261029`：住民臨床摘要卡（純前端整合，無後端變更）——個案詳情頁頂部彙整過敏（紅字警示，高風險加註）、問題清單、目前飲食、最近生理量測（每型別最新值）、疫苗；各區獨立載入、任一失敗僅該區靜默略過。新增純函式 `latestByType`（每型別取最新）＋vitest 5（原 trend 測試區）。前端全量 414 passed、tsc 0；後端未動。影響 frontend(ClinicalSummaryCard、PatientDetailPage、vitalSign api、i18n)。過敏→給藥自動攔截接線仍待後續。
- 2026-10-30 `MODULE-CHARGE-ITEM-DRAFT-20261030`（**L 級金流**，Wilson 選 C 進金流）：可申報服務項目草稿（ChargeItem/LtcsChargeItem）後端＋前端——記住民長照給付服務項目（**給付碼僅驗格式 英數 1–16、不內建捏造官方碼表**＋服務內容＋次數 1–999，status 限 planned/billable）＋病人隔離＋Idempotency＋readback。🔴 **刻意不做（紅線，停等 Wilson＋官方資料）**：金額/費率/部分負擔計算、Claim 彙總、對外申報上傳；回應不含任何金額欄位（測試驗證 priceOverride undefined）。後端 jest 7/7、前端 vitest 4、全量後端無回歸。前端草稿頁含紅線提示橫幅。**異質審查（Codex/Grok）本輪缺席＝residual**（QF-06；L 級最終驗證仍需非作者審查，尚未進行）。影響 backend(charge-item/app.module)、frontend(chargeItem/CaseChargeItemPage/PatientDetailPage)。
- 2026-10-30 `MODULE-LOCATION-EVENT-INGEST-20261030`（Wilson 2026-10-30 明示開發＋承擔法規：人員定位＝緊急調度支援用途、非監控；FHIR 編碼為跨院整合必須）：室內定位事件入站模組（Flag/LtcsLocationEventFlag）後端——接外部定位平台安全/調度事件→FHIR Flag 告警。新增 canonical CodeSystem `ltc-location-event`（住民：fall-suspected/immobility-suspected/sos/geofence-exit；人員調度：dispatch-available/dispatch-assigned/off-site），結構對齊 HL7 RTLS IG。POST /location-events（住民綁 Patient、人員綁 Practitioner；**事件×對象型別硬擋 LTCS-LOC-400-EVENT-SUBJECT-MISMATCH**；對象須本租戶既有；severity 預設[SOS/跌倒=critical]；樓層/區域存 data 擴充；🔴 不收原始座標流）＋GET active；租戶隔離＋write-pipeline 去敏＋Idempotency＋readback。後端 jest 6/6、全量後端無回歸。前端告警檢視＋與定位平台實際接線（需服務憑證/批次拉）待後續。影響 backend(location/app.module)。與定位平台聯盟研究見 docs/research/LOCATION-PLATFORM-FEDERATION-RESEARCH-20261030.md。
- 2026-10-30 `MODULE-DEVICE-20261030`：輔具使用紀錄模組（DeviceUseStatement/LtcsDeviceUse，M）後端＋前端——住民使用中輔具（11 類白名單 輪椅/助行器/拐杖/助聽器/假牙/眼鏡/照護床/氧氣機/鼻胃管/導尿管/其他）＋病人隔離＋Idempotency＋readback；status active。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「輔具使用」入口（登記＋清單）。影響 backend(device/app.module)、frontend(device/CaseDevicePage/PatientDetailPage)。
- 2026-10-30 `MODULE-PAIN-20261030`：疼痛評估模組（Observation 專屬碼 LtcsPainAssessment，照護品質「第五生命徵象」M）後端＋前端——疼痛分數 0–10 NRS(valueInteger，值域硬擋)＋部位(9 白名單，component)＋病人隔離＋Idempotency＋readback；專屬 code 辨識、排除其他 Observation。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「疼痛評估」入口（登記＋清單，≥7 分標紅）。影響 backend(pain/app.module)、frontend(pain/CasePainPage/PatientDetailPage)。
- 2026-10-30 `MODULE-SAFETY-BOARD-20261030`：住民安全警示看板（跨住民聯動）後端＋前端——約束/壓瘡/跌倒/過敏各加 `GET /{x}/board`（列全租戶、**只許 user/system 層、patient 層 403**）；併入各 spec 共 +8 board 測試（跨住民＋patient 層 403）。前端新增導覽「安全警示」頁，彙總高風險（高風險藥物過敏／約束中[未同意標紅]／壓瘡 3 期以上／重傷跌倒）以住民分區、可進個案；住民名由 listCases 對應。後端 jest（4 spec board 全綠）、前端 vitest 5、全量後端無回歸、tsc 0、前端全量 436 passed。影響 backend(restraint/wound/fall/allergy controller)、frontend(4 board api、SafetyBoardPage、App、AppShell)。
- 2026-10-30 `MODULE-RESTRAINT-20261030`：身體約束紀錄模組（Observation 專屬碼 LtcsRestraint，住民權益/評鑑 M）後端＋前端——約束方式(6 白名單)＋**約束原因必填**(法規)＋**家屬同意必填 boolean**(component valueBoolean)＋病人隔離＋Idempotency＋readback；專屬 code 辨識、排除其他 Observation。後端 jest 7/7、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「身體約束」入口（登記＋清單，未同意標紅）。殘留：醫囑連動、約束時限、定時監測/放鬆紀錄。影響 backend(restraint/app.module)、frontend(restraint/CaseRestraintPage/PatientDetailPage)。
- 2026-10-29 `MODULE-FALL-20261029`：跌倒紀錄模組（Observation 專屬碼 LtcsFallEvent，住民安全品質 M）後端＋前端——跌倒地點(7 白名單，以 component 承載)＋傷害程度(無/輕/重，valueString)＋病人隔離＋Idempotency 重放＋readback；專屬 code 辨識、listActive 排除其他 Observation。**屬日常事件紀錄，非法定意外通報（通報為 L 級，另立）**。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「跌倒紀錄」入口（登記＋清單，重傷標紅）。影響 backend(fall/app.module)、frontend(fall/CaseFallPage/PatientDetailPage)。
- 2026-10-29 `MODULE-WOUND-20261029`：壓瘡／傷口紀錄模組（Observation 專屬碼 LtcsWoundAssessment，照護品質 M）後端＋前端——住民壓瘡部位(9 白名單)＋NPUAP 分期(7 白名單)＋病人隔離＋Idempotency 重放＋readback；以專屬 code system 辨識、listActive 排除生理量測/評估 Observation。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「壓瘡／傷口」入口（登記＋清單，第 3 期以上標紅）。影響 backend(wound/app.module)、frontend(wound/CaseWoundPage/PatientDetailPage)。
- 2026-10-29 `MODULE-IMMUNIZATION-20261029`：疫苗接種模組（Immunization/LtcsImmunization，M）後端＋前端——住民疫苗接種記錄（疫苗名稱＋completed/not-done 狀態，未接種必附原因＋批號＋接種時間）＋病人隔離＋Idempotency 重放＋readback；列表只回本病人。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「疫苗接種」入口（登記＋清單，未接種標紅）。影響 backend(immunization/app.module)、frontend(immunization/CaseImmunizationPage/PatientDetailPage)。
- 2026-10-29 `MODULE-CONDITION-20261029`：問題清單／診斷模組（Condition/LtcsCondition，臨床背景 M）後端＋前端——住民慢性病/健康問題登記（分類白名單 problem-list-item/encounter-diagnosis 硬擋＋mild/moderate/severe 選填＋起始時間）＋病人隔離＋Idempotency 重放＋readback；列表只回本病人。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「問題清單」入口（登記＋清單，重度標紅）。影響 backend(condition/app.module)、frontend(condition/CaseConditionPage/PatientDetailPage)。
- 2026-10-29 `MODULE-ALLERGY-20261029`：過敏／不良反應模組（AllergyIntolerance/LtcsAllergyIntolerance，臨床安全 M）後端＋前端——住民藥物/食物/環境/生物製劑過敏登記（分類白名單硬擋＋low/high 風險＋反應表現）＋病人隔離＋Idempotency 重放＋readback。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「過敏紀錄」入口（登記＋清單，高風險標紅）。供給藥五對與伙食忌口把關依據（自動攔截接線待後續）。影響 backend(allergy/app.module)、frontend(allergy/CaseAllergyPage/PatientDetailPage)。
- 2026-10-29 `MODULE-NUTRITION-ORDER-20261029`：飲食醫囑模組（NutritionOrder/LtcsNutritionOrder，M）後端＋前端——住民餐型安排（餐型白名單 普通/糖尿病/軟質/細碎/糊狀/流質/低鹽/低油/腎臟/管灌，硬擋白名單外）＋病人隔離＋Idempotency 重放＋readback；列表只回本病人 active。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端個案詳情頁新增「飲食醫囑」入口（開立＋清單）。影響 backend(nutrition-order/app.module)、frontend(nutritionOrder/CaseNutritionPage/PatientDetailPage)。倉儲 InventoryItem／菜單排程待批。
- 2026-10-29 `VITAL-SIGNS-TREND-20261029`：生理量測趨勢圖（純前端增強，無後端變更、無第三方套件）——新增純函式 `trendByType`（依型別整理成時間遞增序列，排除無型別/無值/壞時間）＋輕量 SVG 折線（每型別≥2 筆才畫，顯示最新值與區間）。前端全量 397 passed（+1）、tsc 0；後端未動。影響 frontend(vitalSign api、CaseVitalSignsPage、i18n)。
- 2026-10-29 `MODULE-HANDOVER-BOARD-20261029`：單位交班看板（跨住民彙整）後端＋前端——新增 `GET /handovers/board`、`GET /handover-tasks/board`（可 status 過濾），列全租戶交班/待辦；**🔴 只允許 user/system 層，patient 層一律 403（不得跨病人）**。後端併入 handover/handover-task spec 共 16/16（含 patient 層看板→403、跨住民彙整、status 過濾），全量後端無回歸。前端新增導覽「交班看板」頁（以住民彙整未完成待辦＋最近交班、可直接標完成、進入該住民交班頁），住民名由 listCases 對應。影響 backend(handover/handover-task controller)、frontend(handover/handoverTask api、HandoverBoardPage、App、AppShell)。跨住民彙整需求完成。
- 2026-10-29 `MODULE-HANDOVER-TASK-20261029`：交班待辦模組（Task/LtcsHandoverTask，S/M）後端＋前端，補齊交班的待辦半部——建立（status=requested）＋列表＋**推進狀態**（requested→in-progress/completed/cancelled，需 Task.u 權限；重讀既有→租戶/病人把關→只改 status→寫回→readback）＋病人隔離＋Idempotency 重放。後端 jest 6/6（含 deny：建缺 Task.c／推進缺 Task.u→403、找不到→400）、前端 vitest 4、全量後端無回歸。前端併入既有「交班紀錄」頁為「交班待辦」區（新增＋標完成）。影響 backend(handover-task/app.module)、frontend(handoverTask/CaseHandoverPage)。跨住民待辦彙整待批。
- 2026-10-29 `MODULE-HANDOVER-20261029`：交班紀錄模組（Communication/LtcsHandover，S）後端＋前端——換班對住民留痕（班別白名單 白/小夜/大夜＋交班內容必填＋routine/urgent 優先度）＋病人隔離＋Idempotency 重放＋readback；列表只回本病人 completed Communication、最新在前。後端 jest 6/6、前端 vitest 4、全量後端無回歸。前端在個案詳情頁新增「交班紀錄」入口（記錄＋清單，緊急標紅）。影響 backend(handover/app.module)、frontend(handover/CaseHandoverPage/PatientDetailPage)。待辦(Task)拆分、班別跨住民彙整待批。
- 2026-10-28 `MODULE-VITAL-SIGNS-20261028`：生理量測模組（Observation/vital-signs，S/M）後端＋前端——8 型白名單（收縮壓/舒張壓/脈搏/體溫/呼吸/血氧/體重/血糖）＋LOINC 碼＋UCUM 單位＋**合理值域硬擋**（越界即 400 `LTCS-VITAL-400-OUT-OF-RANGE`，杜絕打錯落地）＋病人隔離＋Idempotency 重放＋readback；列表只回本病人 vital-signs 類別、排除評估 Observation。後端 jest 7/7、前端 vitest 4、全量後端無回歸。前端在個案詳情頁新增「生理量測」入口（記錄＋清單）。影響 backend(vital-signs/app.module)、frontend(vitalSign/CaseVitalSignsPage/PatientDetailPage)。趨勢圖待批。
- 2026-10-28 `MODULES-EMAR-FE-ORG-PRACTITIONERROLE-20261028`：①給藥 eMAR 前端（床邊五對核對＋給藥紀錄一覽，vitest 共 +10，前端全量 372 passed；commit 36f60f2/b633098）。②依既有 `LtcsPractitionerRole`/`LtcsOrganization` profile 補齊「人員—督導—個案」組織關係後端：organization(機構資料，jest 6/6)＋practitioner-role(人員×機構×角色＋supervisor 延伸欄位、伺服器驗相依皆本租戶既有、不得督導自己、督導看團隊/依人員過濾，jest 8/8)。**新增 Organization 僅為資料、授權仍走每筆租戶標籤、不動 C-01 不靠機構階層的北極星**；照服員↔個案沿用 CareTeam 不重做。影響 backend(organization/practitioner-role/app.module)、frontend(medication-administration)。前端（機構/人員角色畫面）待批。
- 2026-10-31 `B3-ASSESSMENT-CANONICAL-B3-1-20261031`（Lane-G）：Batch3 評估量表 canonical B3-1 身體/ADL 6 量表（adl,iadl,frailty,physical-fitness,rehab,wheelchair）。產物＝`packages/fhir-ig/src/generateAssessments.ts`（源）→ `output/Questionnaire-ltcs-*.json`＋`output/assessment-value-domains.json`(值域 dispatch，後端 assessment-validation 擴充用；output/ 為 build 產物 gitignore、由 generator 重生)。三護欄：iadl=公開 Lawton 0–8/8 題(結構性、無臨床切點)；餘 5 residual(valueType/scoreRange=null、display 骨架、題項/計分待官方 26·28)；每量表標 source、臨床門檻一律 residual-L-level 回 Wilson。Codex 模組驗收 R1→R3 各 Major 均修、確認產物乾淨；畸形 JSON 型別＝L2 邊界 QF-20 停損。控制中樞獨立複驗通過。commit 9e81d78。B3-2~B3-5(28 量表)續建中。
- 2026-11-01 `AUDIT-UNRECORDED-MODULES-20261101`（控制中樞稽核，Wilson 指示「找沒完成/沒錄檔/沒落版/沒審查」＋選 A 補齊）：全專案四沒稽核＋前後端全測實跑（後端 799 passed/0 failed/40 skip、前端 496 passed/0 failed＝無假綠）。唯一系統性洞＝**7 模組已 commit 自測卻未進日誌/規格表/登記/審查**：elimination（排泄）/fluid-intake（水分）/glucose（血糖）/reposition（翻身）/dashboard（彙總）/fall-stats（跌倒率）/wound-stats（壓瘡率），皆 M 級 Observation 或唯讀聚合、含冪等+病人隔離+白名單、無金流。已補 PROGRESS 更新日誌並標「**待模組驗收審查**」。**規格表 MODULE-MATRIX（Lane-G 獨佔）補列＝已派 Lane-G；異質審查＝已派獨立子代理（7 模組從未經非作者審，屬審查債）**。誤報排除：claims=冪等基礎設施已過審、assessment=驗證庫、careplan 測試換名。各 lane 下一接工點重讀本登記。
- 2026-11-01 `GOV-PLANNING-GAP-SPEC-v2.4-20261101`（控制中樞，Wilson 指示「研究所有缺口→更新計畫書/規格表」）：4 條平行唯讀研究子代理完成，彙整為新研究檔 `docs/research/GOV-PLANNING-GAP-RESEARCH-20261101.md`（含官方來源＋四個生效日切點 114/9/1·115/1/1·115/3/17·115/7/1）。七大缺口入 **SPEC-BASELINE v2.4**：①人員**六類**（更正 v2.3「官方4類」，L0070045 115/3/17；補 community-integrated-case-management＋announced-other 動態碼＋internal/external 軸＋資格生命週期）②四包錢計價引擎（B/C/D/E/F/GA/AA 碼、BD03≠DA 陷阱、CMS2-8 月額、外籍30%、🔴 單價/額度/部分負擔須官方附表正本）③長照3.0 intake 放寬可做·給付數字紅線 ④支審申報介接（🔴 API v2.2.1 恐已改版，須抓現行版）⑤評鑑四大項（居家式免安全環境）⑥機構服務類型三分 enum 軸 ⑦喘息/輔具/照顧者記錄骨架。**影響規格表 `docs/MODULE-MATRIX.md`（Lane-G 獨佔）＝待 Wilson 裁定派 Lane-G 折入**（控制中樞不搶寫）。各 lane 下一次接工／安全交接點重讀 SPEC-BASELINE v2.4 與本研究檔；**非紅線記錄骨架（人員六碼、服務類型軸、各記錄模組）可依 QF-04 凍結子批後開工；🔴 紅線（所有金額/碼表/對外申報/官方配分）維持停等 Wilson＋官方正本**。
- 2026-11-01 `AUDIT-UNRECORDED-MODULES-A-FIX-20261101`（Codex 接管 A 方案，commit `dfc0cf4`）：獨立重查發現 `fall-stats`／`wound-stats` 原審查的「零測試」為路徑搜尋誤判；`backend/test/batch9-rate-indicators.spec.ts` 已有 12 項覆蓋月統計、台北月界、非法月份、patient-scope deny、C-01 跨租戶 deny。修正 `vital-signs` 清單過濾：除 `category=vital-signs` 外，必須符合 LOINC 白名單碼，專屬 `glucose-record` 不再重複出現；新增回歸測試。fresh backend：目標 20/20、typecheck 通過、全量 61/62 suites／800 passed／40 skipped／0 failed。施工檔已以明確路徑落版，工作樹乾淨。
- 2026-11-01 `PERSONNEL-V2.4-SIX-CATEGORIES-20261101`（Codex 接管施工）：依 `SPEC-BASELINE v2.4 §1.5b` 完成人員六類白名單與資格生命週期記錄骨架；變更 `backend/src/personnel/personnel.contract.ts`、`backend/src/personnel/personnel.controller.ts`、`backend/test/personnel.spec.ts`、`docs/PROGRESS.md`、`docs/MODULE-MATRIX.md`、本登記。TDD RED→GREEN；personnel 11/11、lint 通過、後端全量 61/62 suites／803 passed／40 skipped／0 failed。第6類官方細碼、附件/Level II-III、30日離職/死亡通報與前端 UI 留作後續；未通過 QF final gate 前不視為全案完成。Claude/其他 AI 接手前置：先讀本筆、SPEC-BASELINE §1.5b 與六類常數，禁止自行硬寫第6類官方碼或進入金流/申報紅線。
- 2026-11-01 `PERSONNEL-LIFECYCLE-30DAY-20261101`（Codex 接管施工）：新增 `POST /personnel/:id/lifecycle`，實作離職／死亡事件 30 日內驗證、`active=false`、事件 extensions、租戶隔離、SMART `Practitioner.r/u` 與 readback；變更 `backend/src/personnel/personnel.contract.ts`、`backend/src/personnel/personnel.controller.ts`、`backend/test/personnel.spec.ts`、`docs/PROGRESS.md`、`docs/MODULE-MATRIX.md`、`docs/SYSTEM-MAP.md`、本登記。TDD RED→GREEN；personnel 13/13、lint 通過、後端全量 61/62 suites／805 passed／40 skipped／0 failed。明確不做政府通報外送、排班撤派、薪資與申報。Claude/其他 AI 接手前置：先核對此端點與 extensions，禁止刪除 Practitioner、放寬 30 日限制或跨接申報紅線；若要做正式通報，需另立 L 級規格與審查。
- 2026-11-01 `PERSONNEL-LIFECYCLE-FRONTEND-20261101`（Codex 接管施工）：前端人員 API／頁面同步 v2.4 六類，解析受控 lifecycle extensions 並顯示在職／已離職／已歿與事件日期；變更 `frontend/src/api/personnel.ts`、`frontend/src/pages/PersonnelPage.tsx`、`frontend/src/i18n/locales/zh-Hant.ts`、`frontend/src/__tests__/personnel.test.ts`、`docs/PROGRESS.md`、`docs/MODULE-MATRIX.md`、本登記。前端全量 45 files／497 passed、typecheck、production build 通過。Claude/其他 AI 接手前置：未知 extension 必須維持不可信，不可在前端自行推導權限停用或接政府通報；先讀本筆與兩筆 backend personnel 登記。
- 2026-11-01 `ORGANIZATION-FACILITY-SERVICE-TYPE-20261101`（Codex 接管施工）：依 v2.4 `MODULE-MATRIX §1.5a` 在 Organization 增加服務類型資料軸；變更 `backend/src/organization/organization.contract.ts`、`backend/src/organization/organization.controller.ts`、`backend/test/organization.spec.ts`、`docs/PROGRESS.md`、`docs/MODULE-MATRIX.md`、本登記。TDD RED→GREEN；organization 8/8、lint 通過、後端全量 61/62 suites／807 passed／40 skipped／0 failed。只做結構 enum 與綜合式推導，不含金額、給付碼、評鑑配分、申報或額度。Claude/其他 AI 接手前置：先核對 extension canonical 與 `serviceTypes` 規則，勿把 `comprehensive` 當成單一基礎類型，也勿自行補官方費率／碼表。
- 2026-11-01 `ORGANIZATION-FACILITY-SERVICE-TYPE-FRONTEND-20261101`（Codex 接管施工）：前端 `/org-roles` 接入服務類型複選與 Organization extension 顯示；變更 `frontend/src/api/organization.ts`、`frontend/src/pages/OrgRolePage.tsx`、`frontend/src/__tests__/organization.test.ts`、`frontend/src/i18n/locales/zh-Hant.ts`、`docs/PROGRESS.md`、`docs/MODULE-MATRIX.md`、`docs/SYSTEM-MAP.md`、本登記。TDD RED→GREEN；前端全量 45 files／499 passed、typecheck、production build 通過。Claude/其他 AI 接手前置：沿用 `FACILITY_SERVICE_TYPE_EXTENSION` 與三種基礎白名單；未知 extension 維持不可信；不得把綜合式當輸入基礎類型、不得接評鑑配分/給付/申報/額度紅線。
- 2026-11-01 `MEDICATION-ATTEMPT-IDEMPOTENCY-FRONTEND-20261101`（多 session 序列第 1 段）：前端 `medicationStatement` 新增 UUID v4 attempt key、重試沿用同一 `Idempotency-Key`、成功讀回後清除 pending key；commit `beddb70`。前端定點 24/24、全量 45 files／501 passed、typecheck、production build 通過。後端接線前不得宣稱完整冪等。
- 2026-11-01 `MEDICATION-ATTEMPT-IDEMPOTENCY-BACKEND-20261101`（多 session 序列第 2 段）：既有 MedicationStatement controller 改為強制 UUID v4 `Idempotency-Key`；attempt identifier、subject＋tenant conditional、同鍵 replay 200、同鍵異內容 409、body FHIR injection 400、readback mismatch 503；變更 `backend/src/medication-statement/medication-statement.controller.ts`、`backend/test/medication-statement-idempotency.spec.ts`、`backend/test/integration.hapi.spec.ts`、`docs/PROGRESS.md`、本登記。RED 9 failed/13 passed → GREEN 28/28；藥品回歸 4 suites／40 passed，typecheck 通過。🟡 真 HAPI `REQUIRE_HAPI` 未設定，40 tests skipped；不得宣稱真實 HAPI 並發/partition 驗收。Claude/其他 AI 接手前置：先讀 `docs/task-packets/ltcs-ng-medication-attempt-frontend-20261101.json` 與 `...backend-20261101.json`，沿用 attempt system/409 契約，不得新增第二路由或恢復舊 active 去重語義。
- 2026-10-31 `B3-ASSESSMENT-CANONICAL-COMPLETE-20261031`（Lane-G）：Batch3 評估量表 canonical **34/34 完成**（控制中樞 committed-source 複驗通過）。公開 6（iadl 0–8/spmsq 0–10/ad8 0–8/gds15 0–15/eat10 0–40/pain 0–10；只結構性值域、零臨床切點）＋residual 28（display 骨架、題項/計分待官方 MOHW 26·28）。每量表 Questionnaire canonical＋值域 dispatch（`output/assessment-value-domains.json`，後端 assessment-validation 讀此擴充，同 barthel/cms 模型）＋source 標注＋clinicalThresholds=residual-L-level。常駐護欄（GB-B3 selftest）：精確 34-code 集合鎖＋切點硬掃（半/全形、遞迴 free-text）＋全 item display＋que-1 遞迴＋多 mutation。分批 commit：B3-1 9e81d78／B3-2 9bd5efc／B3-3 8290563／B3-4 a477c58／B3-5 ecfd904。殘留：residual 28 待官方表單增量（Wilson 待辦）；臨床判讀門檻 L 級回 Wilson；新 34 Questionnaire 待官方 L2；中文數字詞切點掃＝L4 殘留。交棒後端 assessment-validation 擴充。
- 2026-11-03 `UI-NAV-FIX-AND-VISUAL-ARCHIVE-20261103`（Wilson 指示「視窗很醜」＋「這些視覺請紀錄」＋「之前有提供人體模型」）：①S 級前端修正頂部導覽列擠壓致中文標籤逐字直疊（只動 `frontend/src/styles.css`：topnav-links 可換行成塊、navlink 不斷字、brand/user 用 CSS order 左右對齊），桌機與 375px 手機實機驗證，commit `03bfaf9`。②UI 視覺資產歸檔：4 份 HTML 原型（care-dashboard／resident-detail／粉藍儀表板桌面＋手機）自 scratchpad 收進 `docs/ui-mockups/html/`；人體模型圖（`figures/` 6 張，早已追蹤）與八系統面板參考（`references/`）一併納入新建視覺總索引 `docs/ui-mockups/README.md`。皆為視覺方向參考、非實作程式、不被 build 引用。影響前端 lane 與接手 AI：設計對齊請讀 `docs/ui-mockups/README.md`；粉藍為主視覺語言、bodyHub 依此實作。無金流／碼表／申報紅線。
- 2026-11-04 `UI-PINKBLUE-THEME-APPLY-A-20261104`（Wilson 指示「套主題」→選 A 精準套用）：M 級前端施工將粉藍主題正式套進正式前端。`frontend/src/styles.css` :root 新增粉藍色票（--pink/--blue/--pink-strong/--blue-strong/--pink-bg/--blue-bg）＋性別語意（--female=粉／--male=藍）＋粉→藍招牌漸層 --grad-pb；品牌標記（頂欄 .brand-mark、登入）套粉→藍漸層、白字按鈕維持藍守 WCAG AA；統計卡 tone-pink/blue 寫死色碼改色票；個案卡新增「女粉男藍」左緣標色 `.case-card[data-sex]`（`PatientListPage.tsx` 帶 data-sex）；`case-nav.test.tsx` 補性別斷言。驗證：typecheck＋60 檔 572 測試＋vite build＋四情境實機全綠，commit `4b00051`（僅 3 檔）。影響前端 lane 與接手 AI：粉藍已落地至色票層，新頁沿用 --pink/--blue/--female/--male 即可；保留 2026-10-30 藍導覽列決定。未掃入他人 `packages/fhir-ig/**` 未提交變更。無金流／碼表／申報紅線。**✅ Wilson 2026-11-04 檢視後回「好」驗收結案**，本輪關閉、非待審；殘留（詳情頁性別標色、55 頁逐頁寫死色碼稽核、本次 diff 獨立異質審）轉為後續可選任務，未納本輪。
- 2026-11-04 `PERIODIC-REVIEW-AND-RECORD-REPAIR-20261104`（Wilson 指示「定期審查」→「修補不足與錯誤」）：🔍 規格↔進度定期審查後修補記錄層破綻。**修補**：①`STATUS.md` 過期 3 天（停 11/01，誤標各 lane 待命）→刷新至 11/4 現況（四包錢 A/B＋bodyHub＋規範查詢＋粉藍主題 A 皆交付）；②`PROGRESS.md` 檔頭時間戳停 11/01→同步 11/4；③工作樹掛 82MB OCR 模型二進位（`infra/ocr-worker/*.traineddata`）＋執行期 `backend/data/pharmacist-ocr-status.ndjson`→根 `.gitignore` 加規則擋入版（防未來誤 commit）。**📣 通知 Lane-G（FHIR-IG writer）**：`packages/fhir-ig/structuredefinitions/**` 有 **147 檔 SD delta**（每檔僅改 1 行、疑 generateAssessments 重生成 date 戳）長期未提交；請該 lane 自行 **commit-or-revert**，控制中樞依 QF-05 單一寫入者**不代提交**。**審查一致項（無需修）**：紅線紀律（金額/碼表/配分全標 🔴 待官方、只做骨架不捏造）、commit 真實性（無幽靈 commit）、模組完成度對齊 roadmap。**🔴 記錄在案殘留（非本輪修補範圍）**：SPEC 未凍結＋Codex C-01（伺服器逐物件授權）/C-02（durable scheduler+outbox）兩 Critical 未閉、第一波五模組正式 deployment closure 未閉合、四包錢官方值上線前須人工覆核。commit 僅動 docs/治理檔（STATUS.md／PROGRESS.md／.gitignore／本檔），無程式/金流/schema。
- 2026-11-04 `FHIR-IG-DATE-CHURN-ROOTFIX-20261104`（Wilson 指示「你接受這個改動…立即把他復原並安排妥當…該落版就落版」，**撤銷前一筆對 Lane-G 的 commit-or-revert 請求**）：Wilson 直接授權控制中樞接管 Lane-G 的 147 檔工作樹 delta（QF-03a 蓋過單一寫入者分工；時無 Lane-G session 併發）。**根因**：147 檔唯一變動為 `"date"` 欄（2026-10-31→11-03、零實質內容），源自 `packages/fhir-ig/src/conformance.ts` 的 `igDate()` 用 `new Date()` 蓋當天牆鐘。**修正（落版 `53a67c5`）**：`igDate()` 決定性化＝新增 `IG.releaseDate="2026-10-31"`、改回傳 `process.env.LTCS_IG_DATE ?? IG.releaseDate`；`npm run build` exit=0＋validate 自測 ALL PASS；重生成後 147 檔 git diff 無實質內容（numstat 0 0）＝churn 根治、具決定性。147 檔已 `git checkout` 復原、工作樹全乾淨。**對 Lane-G 的影響/接手**：日後重跑產生器不再產生 date-only diff；正式改版時以 `LTCS_IG_DATE=YYYY-MM-DD` 覆寫。🟠 殘留：產生器 LF 與 repo CRLF 偶有換行噪音（git diff 歸零、benign；永久靜音可加 `.gitattributes`，未納本輪）。僅動建構期日期戳，不涉臨床 profile 結構/金流/schema/租戶隔離。
- 2026-11-04 `OCR-MODEL-BUNDLE-IN-INSTALLER-20261104`（Wilson 指示「OCR 要讓每個版本/單機/手機都能用」「包進安裝包、安裝完解壓即用、幹嘛還要下載」）：🛠️ M 級 infra（`infra/ocr-worker/**`，Wilson 授權；時無 Lane-I/R session 併發）。**真缺口**：compose 早設 `OCR_MODEL_DIR=/app/.ocr-models`+`OCR_MODEL_SHA256`，執行期 `model-integrity.ts` 強制 sha256 驗證且純本機不外連，但 **Dockerfile 從未 COPY 模型** → 容器/新部署模型目錄空 → OCR fail-closed（LTCS-OCR-031）不可用。**修（commit `fab8452`）**：①`Dockerfile` `COPY .ocr-models` 烘入映像＋建置守門（缺模型即 build 失敗）②`models.manifest.json` 單一事實來源③`scripts/prepare-models.mjs` 建置前置（本機有且符→跳過／`OCR_MODELS_SRC_DIR` 離線預置→複製驗／否則一次性下載驗；**客戶端不下載**）④README 部署段⑤`prepare-models.test`（QF-07）。**驗證**：typecheck exit=0、prepare-models exit=0（既有模型 sha256 驗證通過、冪等離線）、新測 3/3、建置守門缺模型 live exit=1。**接手/部署者注意**：組裝安裝包的建置端先 `npm run prepare:models` 再建映像；客戶端安裝後解壓即用、不下載；手機依 `docs/SPEC-offline-edge-node.md` 經 LAN 交地端主機辨識（原圖不出機構）。🔴 不碰紅線（純公開 tesseract 模型；Gemini gateway 維持封鎖）；`.gz`/`.traineddata` 不入 git、只隨安裝包配送。🟠 殘留：真樣本準度、Windows 單機安裝程式（未來）、手機瀏覽器自帶離線 OCR（另案）。
- 2026-11-05 `C-01-TENANT-AUTHZ-RESIDUAL-CLOSE-20261105`（Wilson 指示「依序做」A→B→C→D 之 A＝資料隔離地基）：🛠️ L 級安全（`backend/src/**`、`backend/test/**`，frozen program-envelope intent 範圍內）。**複驗更正**：獨立掃描＋親讀原始碼確認 Codex Critical C-01「伺服器端逐物件授權」早已實作並經多輪異質審（`backend/src/tenant/tenant-authz.service.ts` 逐物件授權、巢狀 Bundle 遞迴、patient-scope 綁 launch、`stampWriteTenant` 寫入蓋章、`backend/test/cross-tenant.e2e-spec.ts` 52+ 條 leaky 攻防），**更正先前對 C-01 殘留量的高估**。**補唯一殘留漏洞（commit `d3729d8`）**：`ClaimsController.submit` 去重命中(created:false)時回傳既有台帳只做租戶 enforce、未綁 patient-scope → patient-scope token 可用同鍵重放取回「同租戶他病人」台帳（跨病人 IDOR）；比照 `fhir.controller.ts` 統一出口補 `enforcePatientScope`；`backend/test/claims.spec.ts` 加 test-first 重現（紅-if-reverted→綠 403 CROSS-PATIENT）。**補領域端點 leaky 攻防（commit `bcb2d46`）**：`cross-tenant.e2e-spec.ts` 加生命徵象代表性案例（直接跨租戶讀 403＋leaky 下游把 B 租戶 Observation 混入 A 結果→端點 bundle 逐物件 enforce 整包 403）。**驗證**：backend 72 套/905 測試綠、1 套 skip（需 live HAPI）、tsc exit=0；**異質審查（獨立子代理對抗性複審）PASS**（修補完整覆蓋兩路徑、回歸測試真守衛、leaky 非空包假綠、無新繞過/過度拒絕）。**接手/其他 AI 注意**：claims 寫入路徑的出口授權必與 `fhir.controller` 一致（租戶→patient-scope）；新領域端點若 search 經 leaky 下游務必於 controller 對結果 bundle `enforce`。🔴 **C-01 待 Wilson 殘留**：生產級 RS256/JWKS token 驗證未實作（`backend/src/auth/smart-token.service.ts` 對非本機環境 boot 直接 throw＝fail-closed、非可繞過）＝**待 Wilson 指定正式 IdP**；update/remove 真 HAPI 回歸（HAPI 未起時 skip）、其餘領域端點 leaky 覆蓋為後續。不碰金額/碼表/申報金流紅線。
- 2026-11-05 `C-02-RELIABILITY-VERIFY-AND-FASTDLQ-20261105`（Wilson 指示「依序做」之 B＝可靠性骨幹/緊急提醒不漏接）：🛠️ 可靠性傳輸層（`reliability/**`，frozen program-envelope intent 範圍內）。**複驗更正**：獨立掃描確認 `@ltcs-ng/reliability`（BullMQ+ioredis）骨幹早已建好且測過——durable 時間排程、outbox（live BullMQ+參考狀態機）、retry/DLQ、補掃 close-stale、時間性嚴重度升級、RedisFlagStore 持久化＋BFF FHIR Flag 投影、fail-closed boot gate，17 測（Redis 起 110 綠／未起 89 綠 33 skip），STATUS「整條收束」屬實、非未建。**補 1 parity（commit `01d27dc`）**：live `createDedupedOutboxWorker` 對永久性錯誤過去一律重試 5 次；新增 `reliability/src/runtime/bullmq/retryClassification.ts`（純函式 `NonRetryableOutboxError`/`isNonRetryable`/`toBullMqThrow`→BullMQ `UnrecoverableError` 快速 DLQ）＋`reliability/test/retry-classification.test.ts` 5 測，對齊參考狀態機 `processor.ts` retryable===false→dead；`outboxQueue.ts` catch 改 `throw toBullMqThrow(e)`（DownstreamBusyError 延後分支不變）。驗證：reliability 89 綠/33 skip、tsc=0。**誠實限制**：UnrecoverableError 快速 DLQ 端到端需 live Redis（既有整合測試在 Redis 起時覆蓋、此次未起），本輪單元證明分類/映射。**接手/其他 AI 注意**：live outbox effect 若遇「重試也不會成功」的永久拒絕，應丟 `NonRetryableOutboxError`（或 `IdempotencyConflictError`）以快速 DLQ、勿丟泛用 Error。🔴 **C-02 剩餘非作者能自閉**：①告警升級對象/管道/未確認重發政策＝**待 Wilson 決策**；②部署保證（Redis AOF fsync everysec/always、多副本、跨程序嚴格互斥 fencing token）＝待部署決策；③整合接線（排程改接真 FHIR 分頁讀取器、flag 寫回 FhirFlagSink→FHIR、outbox 接 BFF 申報台帳）＝可做但證明需 live Redis+HAPI。不碰金流值/申報送件紅線。
- 2026-11-06 `WAVE1-INVENTORY-STOCK-MOVEMENT-20261106`（Wilson「依序做」之 C＝第一波落版，第一刀）：🛠️ M 級（`backend/src/inventory/**`、`backend/test/inventory.spec.ts`，frozen program-envelope 範圍內）。複驗第一波發現倉儲只能新增品項、不能記進出異動（落版門檻「庫存異動」缺口）。補 append-only 異動流水帳：`POST /inventory-items/:id/movements`（in→+q、out→−q、adjust→帶號 delta；負庫存防呆 409 INSUFFICIENT-STOCK 不落帳；冪等不重複扣、同鍵不同內容 409；機構層拒 patient；readback）＋`GET /inventory-items/:id/movements`（流水帳＋目前庫存＝底數＋Σdelta）。commit `b8eedaa`。**異質審查（獨立子代理）判退修、兩 Major 復現為真並修**（commit `23a1f72`）：#1 冪等鍵綁品項（`idemValue=itemId::key`，原只綁 key+租戶→跨品項同鍵被 conditionalCreate 誤命中、靜默遺失異動並回傳他品項紀錄）；#2 異動 readback 補 `materialEqual` 整資源完整性（擋下游竄改 delta 致 GET 餘額錯）。驗證：inventory 20/20 綠（含跨品項同鍵、delta tamper 紅-if-reverted 測）、backend 全套 914 綠、tsc=0。**接手/其他 AI 注意**：庫存異動冪等鍵為 per-item（itemId::key）；新異動務必對 readback 做 materialEqual。🔴 殘留：真 HAPI 整合測試（REQUIRE_HAPI，需起隔離 HAPI、倉儲落版下一步）、並發「不同鍵同品項」out 負餘額 TOCTOU（HAPI 條件更新、部署階段）。依 Wilson 批次驗收，第一波未全收不宣稱完成。不碰金額/申報/額度紅線（輔具二擇一/核銷維持 Wilson）。
- 2026-11-06 `WAVE1-ASSISTIVE-READ-ENDPOINT-20261106`（Wilson「繼續執行進度＋連動 session」；連動 session 因 Remote Control 無法開、改控制中樞自線）：🛠️ M 級（`backend/src/assistive-device-registration/**`、`backend/test/assistive-device-registration.spec.ts`）。複驗輔具只有 `@Post()`、無 list/read＝前線登錄完看不到（「好用」破洞、落版缺口）。補 `GET /assistive-device-registrations/active?patientId=`（比照 `vital-signs.controller.ts` listActive：租戶逐物件 enforce＋patient-scope 綁 launch patient＋requireScope＋subject 過濾；patient 層只能列自己、user 層可列本租戶任一病人）。commit `fc7462b`。驗證：assistive 7/7 綠（+4 列表測：初始0/登錄後列本病人、patient 層自己 vs 他病人 403 CROSS-PATIENT、缺 Basic.r 403、leaky 下游 B 租戶 403 CROSS-TENANT）、tsc=0。**接手/其他 AI 注意**：輔具現有 GET active 端點；前端清單 UI 尚未接（下一步）。🔴 殘留：前端清單 UI、真 HAPI 整合測試（部署階段）。不碰紅線：純讀取登錄記錄；輔具二擇一/額度/核銷/3年狀態機維持 Wilson deferred。

---

補錄（2026-11-01）：交付前證據索引新增 `docs/evidence/hapi-batch5-20261101.md`、`docs/evidence/hapi-batch6-20261101.md`、`docs/evidence/hapi-batch9-20261101.md`、`docs/evidence/ocr-redis-no-phi-20261101.md`；所有 skipped 均不計入通過，Gate6 `$export`、正式部署與 QF final gate 仍為紅線殘留。
補錄（2026-11-01）：`SPEC-BASELINE.md` 現行人員分類決策已對齊 v2.4 六類；v2.3 四類與更早三類降為歷史，不得作為現行白名單。影響所有接手 lane，下一安全交接點須重讀 SPEC-BASELINE 與本登記。

## 四、紀律（防版本紊亂）
1. **一角色一正式檔**（見上表），不得另存第二份同角色文件。
2. **要新增同類文件先查本檔**；真要新增須在此登記並標關係（取代＝記 supersededBy／補充＝記連結）。
3. **規格變動即更新 SPEC-BASELINE 並記 supersededBy**；日誌只在 PROGRESS 更新日誌 append，不改歷史行。
4. **主系統 MD（AGENTS.md）保持精簡**：放本檔與專案 overlay 指標，以及確實必須常駐的專案執行規則；共享清單正文只存本檔一份。

補錄（2026-11-01）：`MEDICATION-ATTEMPT-IDEMPOTENCY-HAPI-GATE-20261101`（控制中樞強制閘）— `REQUIRE_HAPI=1` 實跑 `integration.hapi.spec.ts -t MedicationStatement`；因 `127.0.0.1:8081/fhir/metadata` 未提供服務，2 cases 明確 FAIL、38 cases skipped。此收據只證明 fail-closed gate 有效，不代表 HAPI 程式錯誤已定位；下一手需先處理內網 HAPI/Keycloak 整合與測試入口，再重跑。
補錄（2026-11-01）：`MEDICATION-ATTEMPT-IDEMPOTENCY-HAPI-ISOLATED-20261101` — 啟動隔離 HAPI/Keycloak stack 並 bootstrap realm；custom auth image 對 `tenant-A` 回 partition name 不合法，改用 stock HAPI 做非 SMART 的 boundary evidence，MedicationStatement 真 HAPI 2/2 通過；測試容器已停止。此證據只涵蓋 partition/conditional create，不涵蓋自訂 SMART interceptor；下一輪 owner 為 infra/hapi，需修 partition naming/routing 契約後再用 custom image 重跑。

補錄（2026-11-01）：`MEDICATION-BATCH6-CSV-MASTER-GATE-20261101` — Batch 6 Medication foundation 已將藥師 CSV 預覽接到伺服器 `MedicationMasterService`；健保碼未知或主檔未就緒一律拒絕，避免前端假碼進正式 FHIR。commit `afea8de`；測試證據為 backend 5/5、lint/build、frontend CSV/workbench 5/5、typecheck。後續仍需紙本 OCR、藥師確認、FHIR readback、CSV adapter 與模組驗收。

補錄（2026-11-01）：`MEDICATION-BATCH6-PAPER-INTAKE-GATE-20261101` — 新增藥師紙本輸入註冊契約與 institution scope endpoint；只接受 local-file opaque handle，不接受 path／原圖／OCR 全文，且人工覆核前禁止雲端 provider 與 FHIR write。commit `435daa1`；backend pharmacist 定點 7/7、lint/build 通過。後續 owner 仍為 Batch 6：實際 OCR job、人工確認與 readback。

補錄（2026-11-01）：`MEDICATION-BATCH6-OCR-REVIEW-ENVELOPE-20261101` — OCR worker 對外交接改用最小 `needs-review` envelope，只含 opaque handles 與摘要，不含 OCR 原文／欄位；`reviewRequired=false` 與非法 handle 皆拒絕。commit `40c00f1`；OCR 定點 28 passed／2 skipped、typecheck 通過。

補錄（2026-11-01）：`TEN-MODULE-WAVE-PLAN-20261101` — 十模組施工波次計畫已建立於 `docs/superpowers/plans/2026-11-01-ten-module-wave-plan.md`；每模組獨立閉環、測試、commit、登記，並排除金流／申報／薪資／法定通報紅線。

補錄（2026-11-01）：`MEDICATION-BATCH6-PHARMACIST-CONFIRM-20261101` — CSV 預覽列新增藥師人工確認；正式藥品主檔查詢成功後才呼叫既有 MedicationStatement command，並以 Patient／server id／active／NHI code readback 驗證後回報成功。commit `32cc347`；前端定點 7/7、typecheck、production build 通過。

補錄（2026-11-01）：`FIVE-MODULE-WAVE-1-20261101` — 第一波五模組鎖定 Medication、菜單、倉儲、照顧者支持、輔具登記；採連續施工，五模組各自閉環與入帳後才進下一波。

補錄（2026-11-02）：`MEDICATION-BATCH6-OCR-STATUS-HANDOFF-20261102` — 新增藥師 OCR 狀態交接契約與 institution-scope endpoint；只允許 opaque handles／狀態摘要，拒絕原文與未人工覆核結果。commit `16cddb3`；backend pharmacist 8/8、lint/build 通過。

補錄（2026-11-02）：`FIVE-MODULE-WAVE-BATCH-ACCEPTANCE-20261102` — 第一波五模組改採整批交付；五模組全部完成、整合、測試與批次驗收前，不對外宣稱波次完成，也不切換後五模組。

補錄（2026-11-02）：`FIVE-MODULE-FRONTEND-EVIDENCE-20261102` — 菜單與倉儲頁新增前端閉環測試，覆蓋空清單與輸入阻擋；2/2 通過、typecheck/build/diff check 通過，commit `5ec7c7c`。僅為證據補強，不代表五模組波次完成；照顧者支持、輔具登錄前端及 Medication OCR durable 查詢仍待施工。

補錄（2026-11-02）：`CAREGIVER-SUPPORT-FRONTEND-20261102` — 新增照顧者支持 API、個案頁、路由與入口；relatedPersonId 與支持類型交由後端白名單及病人隔離驗證，前端不計價、不推導給付資格。測試 2/2、typecheck/build/diff check 通過，commit `e77febc`。五模組波次仍未整批結案。

補錄（2026-11-02）：`ASSISTIVE-REGISTRATION-FRONTEND-20261102` — 新增輔具登記 API、個案頁、路由與入口，涵蓋申請狀態與資產編號；後端維持 Basic profile、tenant、Patient scope、白名單與 readback。測試 2/2、typecheck/build/diff check 通過，commit `d8a0df5`。五模組波次仍未整批結案。

補錄（2026-11-02）：`FIVE-MODULE-FRONTEND-REGRESSION-20261102` — 前端全量回歸 51 test files／517 tests 全數通過，typecheck 與 diff check 通過；僅證明現有前端未回歸，Medication OCR durable 查詢與後端整合尚未關閉。

補錄（2026-11-02）：`MEDICATION-OCR-DURABLE-STATUS-20261102` — OCR 狀態現在寫入最小 durable NDJSON registry，並提供 institution-scoped GET 查詢；只存 opaque handles 與狀態摘要，FHIR 仍鎖在人工覆核後。後端 8/8、lint 通過，commit `0c1fab0`。真實檔案上傳／worker 接線與第一波批次驗收仍待完成。

補錄（2026-11-02）：`MEDICATION-INTAKE-DESCRIPTOR-BRIDGE-20261102` — 前端增加 descriptor bridge 與安全 receipt 驗證；不接受瀏覽器偽造 handle，不把原圖／原文送 BFF 或 Gemini。測試 2/2、typecheck 通過，commit `8bee2a6`。實際本機 OCR agent bridge 尚未部署。

補錄（2026-11-02）：`OCR-LOCAL-INTAKE-ENQUEUE-BRIDGE-20261102` — 地端 OCR agent 現可透過 `registerAndEnqueueLocalFile` 完成 source handle producer → sanitized queue descriptor，拒絕把影像內容放入 queue；測試 1/1、typecheck 通過，commit `250b4d0`。實際裝置入口／部署仍待接線。

補錄（2026-11-02）：`FIVE-MODULE-PAGE-REGRESSION-20261102` — 照顧者支持、輔具登記頁加入批次回歸測試；2/2、typecheck 通過，commit `2ef71c7`。此為五模組批次證據補強，不代表整批已正式驗收。

補錄（2026-11-02）：`MEDICATION-OCR-STATUS-FRONTEND-20261102` — 藥師工作台前端可查詢 durable OCR status；只允許 jobId／狀態摘要，維持 FHIR blocked，不接收原文。測試 3/3、typecheck 通過，commit `c85c5b3`。

補錄（2026-11-02）：`MEDICATION-OCR-STATUS-HANDOFF-20261102` — OCR worker 增加最小 status handoff adapter，固定 needs-review 與 FHIR blocked；測試 3/3、typecheck 通過，commit `8c2d3d5`。真實 Redis／worker 回報仍待整批驗收。

補錄（2026-11-02）：`FIVE-MODULE-OCR-REGRESSION-20261102` — OCR worker 全量回歸 16 files／82 passed／3 skipped；skipped 不計入通過，保留真 Redis／模型環境依賴殘留。

補錄（2026-11-02）：`FIVE-MODULE-OCR-REAL-REDIS-20261102` — 舊 Redis 3.0.504 因 BullMQ 版本門檻不合格；以隔離 Redis 7 容器 16379 重跑真 BullMQ pipeline／privacy boundary，8/8 passed，typecheck 通過，容器已停止。正式環境 Redis 版本升級仍是部署殘留。

補錄（2026-11-02）：`MEDICATION-OCR-BFF-STATUS-REPORTER-20261102` — OCR worker 新增可由 `PHARMACIST_STATUS_URL` 啟用的 BFF status reporter；只回報最小 needs-review 封包，錯誤 fail-closed 記錄。測試 5/5、typecheck 通過，commit `53b2884`。隔離 BFF＋Redis 同時實跑仍待完成。

補錄（2026-11-02）：`MEDICATION-OCR-STATUS-E2E-20261102` — 隔離 Redis 7、真 BullMQ worker、HTTP BFF receiver 端到端 1/1 通過；回報封包不含 OCR text／fields，測試後容器清理。commit `0b8104d`；正式部署設定仍待補齊。

補錄（2026-11-02）：`FIVE-MODULE-BATCH-REGRESSION-20261102` — 前端 53／522、backend lint、OCR worker 18／85 passed／3 skipped 均有新鮮證據；skipped 不升格為通過，第一波五模組整批驗收仍待完成。

補錄（2026-11-02）：`OCR-COMPOSE-BFF-WIRING-20261102` — compose 已把 OCR worker 的 `PHARMACIST_STATUS_URL` 接到內網 BFF，並加上 BFF 啟動相依；compose config 驗證通過，commit `dc7ea7c`。

補錄（2026-11-02）：`FIVE-MODULE-BACKEND-BUILD-FIX-20261102` — 修正 OCR registry receipt 型別造成的 TS4053，backend build/lint 與 pharmacist-workbench 8/8 通過，commit `2793bbb`。

補錄（2026-11-02）：`FIVE-MODULE-20-STEP-REGRESSION-20261102` — 第 20 步批次回歸證據：Redis 7＋真 BullMQ＋HTTP BFF status handoff 9/9；前端 53／522、typecheck/build；backend build/lint；compose config 全部通過。正式整批驗收仍未結案，因裝置檔案入口、部署 Redis/TLS/認證、五模組後端整合 receipt 與 QF manifest gate 尚未閉合。

補錄（2026-11-02）：`FIVE-MODULE-FINAL-GATE-ATTEMPT-20261102` — 依規範嘗試執行 executable QF final gate，但當前 Git Bash 無法解析共享腳本路徑，未產生有效 finalGate 結果；不得宣稱交付完成。

補錄（2026-11-02）：`FIVE-MODULE-MANIFEST-WIRING-20261102` — 新增五模組專用 QF v8 manifest；以正確 Git Bash 路徑重跑後仍為紅，原因為 re-run command／finalGate／delivery closure 尚未閉合。此紅結果已入帳，未冒稱交付。

補錄（2026-11-02）：`FIVE-MODULE-MANIFEST-RECHECK-20261102` — manifest 修正後再次實跑 gate；紅項已收斂為 command 安全邊界、證據新鮮度、roundDelta 綁定與 finalGate conditional，未把紅結果升格為完成。

補錄（2026-11-02）：`FIVE-MODULE-SMOKE-VERIFIER-20261102` — 新增專案內可重跑 smoke verifier，檢查五模組檔案與 OCR／compose 紅線接線；本機 15 項檢查通過，正式交付仍待 gate 紅項閉合。

補錄（2026-11-02）：`FIVE-MODULE-QF-PATH-FIX-20261102` — 修正 manifest ROOT 路徑解析，加入 evidence-local wrapper；兩種入口均通過 15 項 smoke checks，正式 gate 紅項已由 10 降至 8。

補錄（2026-11-02）：`FIVE-MODULE-QF-IMMUTABLE-COMMIT-20261102` — deliveryCommit 已綁完整 immutable hash；正式 gate 紅項收斂至 repository closure、roundDelta、finalGate 與 P9，仍未宣稱交付。

補錄（2026-11-02）：`FIVE-MODULE-SECRET-SCAN-MACHINE-20261102` — 新增可機讀 secret scan 證據，五模組交付範圍無 credential-shaped matches；manifest evidence 數升為 5，正式 gate 仍保留 4 個紅項。

補錄（2026-11-02）：`FIVE-MODULE-BACKEND-REGRESSION-20261102` — 五個 backend suite 以 JSON reporter 完成新鮮回歸：36/36 通過、0 failed、0 pending；證據已綁 manifest。

補錄（2026-11-02）：`FIVE-MODULE-QF-FINAL-RECHECK-20261102` — 納入 backend 新鮮證據後重跑 QF gate；Evidence 6，仍保留 4 個正式交付紅項。

補錄（2026-11-02）：`FIVE-MODULE-FRONTEND-REGRESSION-JSON-20261102` — 前端全量 Vitest 新鮮回歸 169 suites／522 tests 全數通過，證據已綁 manifest。

補錄（2026-11-02）：`MEDICATION-LOCAL-AGENT-FRONTEND-BRIDGE-20261102` — 藥師紙本圖片／PDF 現在會呼叫設定的本機 OCR agent，未設定或不安全回應拒絕；5/5、typecheck、build 通過。正式 agent 部署仍待完成。

補錄（2026-11-02）：`MEDICATION-LOCAL-AGENT-DEPLOYMENT-PREFLIGHT-20261102` — 新增 agent URL 範例與接手部署契約，明列認證、CORS、真機 E2E、MIME/大小與隱私邊界；狀態仍為部署前置。

補錄（2026-11-02）：`MEDICATION-LOCAL-AGENT-LISTENER-20261102` — OCR worker 新增 opt-in loopback HTTP listener；2/2 contract tests、typecheck/build 通過，未設定 token/port 時停用，正式部署仍待驗收。

補錄（2026-11-02）：`FIVE-MODULE-REPOSITORY-PREFLIGHT-20261102` — 最新 HEAD 的 repository durability preflight 通過，工作樹乾淨；正式 final gate 仍未通過。

補錄（2026-11-02）：`FIVE-MODULE-P9-EVIDENCE-20261102` — P9 入口證據已補齊並標 pass；production deployment／finalGate 仍維持未完成。

補錄（2026-11-02）：`FIVE-MODULE-OCR-FULL-REGRESSION-20261102` — OCR worker 全量 19 files／87 passed／3 skipped／0 failed；skipped 不升格，證據已寫入 manifest。

補錄（2026-11-02）：`FIVE-MODULE-OCR-REDIS7-RECHECK-20261102` — 隔離 Redis 7 重跑後 19 files／89 passed／1 skipped／0 failed；只剩 Windows symlink 權限環境案例。

補錄（2026-11-02）：`FIVE-MODULE-OCR-EVIDENCE-SEMANTICS-20261102` — evidence status 校正為整條命令 exit 0 的 pass，JSON note 保留 Windows symlink skipped；不升格 skipped 個案。

補錄（2026-11-02）：`FIVE-MODULE-RESIDUAL-TRUTH-RECHECK-20261102` — 重新核對 compose 與 local-agent listener，將 manifest 的裝置入口殘留改為「已實作／未正式啟用與真機驗證」，並保留 deployment／finalGate 紅項；未升格交付。

補錄（2026-11-02）：`FIVE-MODULE-LOCAL-AGENT-ISOLATED-E2E-20261102` — 隔離 Redis 7＋本機 listener 實測 202／401、opaque handle 與本機 source boundary；證據已寫入 `five-module-local-agent-e2e-20261102.json`，不代表 production 或真機 UX 完成。

補錄（2026-11-02）：`FIVE-MODULE-DELIVERY-RECHECK-R2-20261102` — 建立新的驗收時間窗與 r2 manifest，更新前端／backend／OCR／secret／smoke 新鮮證據；舊 manifest 保持歷史狀態，正式部署與 finalGate 仍未閉合。

補錄（2026-11-02）：`FIVE-MODULE-QF-R2-RECHECK-20261102` — r2 gate 已消除 evidence stale 與 L4 ledger 紅項；剩餘 4 項皆為 finalGate／frozen delivery 相關，未升格交付。

補錄（2026-11-02）：`OCR-LOCAL-AGENT-PREFLIGHT-20261102` — 新增並驗證部署前置閘；缺設定拒絕、合成設定通過、不輸出秘密。正式部署與真機 E2E 仍待外部狀態。

補錄（2026-11-02）：`OCR-LOCAL-AGENT-E2E-RUNNER-20261102` — 新增 fail-closed E2E runner 與機讀證據；正式工作站 agent 不可用時不會假裝通過。

補錄（2026-11-02）：`FUNCTIONAL-DOMAIN-ROADMAP-20261102` — 新增 238→功能域的收斂路線與波次排序，將第一波五模組正式收尾、後續非紅線功能域與紅線域分離記錄。

補錄（2026-11-02）：`SPEC-V2.5-FUNCTIONAL-DOMAIN-DELIVERY-20261102` — `SPEC-BASELINE.md` 與 `SYSTEM-MAP.md` 已同步功能域交付規則；後續 AI 接手前必讀 v2.5 與功能域路線圖。

補錄（2026-11-02）：`ORG-PERSONNEL-ORG-REFERENCE-20261102` — `backend/src/personnel/personnel.controller.ts` 與 `backend/test/personnel.spec.ts`；建立人員時驗證登錄機構為同租戶既有 Organization，定向測試 14/14、typecheck 通過。驗收範圍為本輪資料完整性修正，非整個功能域完成。

補錄（2026-11-02）：`ORG-PRACTITIONER-ROLE-SUPERVISOR-ORG-20261102` — `backend/src/practitioner-role/practitioner-role.controller.ts` 與 `backend/test/practitioner-role.spec.ts`；督導角色與被建立角色必須同 Organization，定向測試 9/9、typecheck 通過。驗收範圍為本輪資料完整性修正，非整個功能域完成。

補錄（2026-11-02）：`ORG-PRACTITIONER-ROLE-INACTIVE-20261102` — `backend/src/practitioner-role/practitioner-role.controller.ts` 與 `backend/test/practitioner-role.spec.ts`；停用 Practitioner 不得建立新 PractitionerRole，定向測試 10/10、typecheck 通過。驗收範圍為本輪生命週期修正，非整個功能域完成。

補錄（2026-11-02）：`ORG-ROLE-UI-INACTIVE-GUARD-20261102` — `frontend/src/pages/OrgRolePage.tsx`、`frontend/src/i18n/locales/zh-Hant.ts`、`frontend/src/__tests__/org-role.test.tsx`；停用人員不可在 UI 指派角色，UI smoke 1/1、typecheck、production build 通過。

補錄（2026-11-02）：`CASE-CAREPLAN-PATIENT-REFERENCE-20261102` — `backend/src/careplan/careplan.controller.ts` 與 `backend/test/cpcase-atomic.spec.ts`；照顧計畫交易前驗證同租戶既有 Patient 與 Patient.r，原子交易測試 36/36、typecheck 通過。

補錄（2026-11-02）：`CODEX-CONTINUOUS-SESSION-HANDOFF-20261102` — 本段 Codex 施工交接紀錄集中於 `docs/PROGRESS.md`「Codex 連續施工交接紀錄」；列出 `9deb9d2`、`7b83f36`、`582e123`、`5998e20`、`12edc89` 的修改範圍、測試證據、殘留與未納入的使用者 dirty file。後續 AI 接手先讀此段，再依功能域路線繼續，不把局部綠燈誤報成全案完成。
補錄（2026-11-17）：`CR-02-STATS-DATE-AND-20261117`—變更需求單 CR-02 已落地於 `backend/src/service-stats/service-stats.ts`、`backend/src/fall-stats/fall-stats.ts`、`backend/src/appointment-stats/appointment-stats.controller.ts` 與對應 specs；三模組月份 date query 改為 AND 陣列，定向測試與 typecheck 通過。CR-01/03/04/05/06/07/08 未由本輪變更處理。

補錄（2026-11-17）：`CR-03-FAKE-STORE-PATIENT-FILTER-20261117`—`backend/test/fixtures.ts` 新增 `patient`／`subject` 查詢過濾，`backend/test/fixtures-query.spec.ts` 新增反證測試 1/1；此為測試可觀測性補強，不宣稱 CR-03 全部完成。

補錄（2026-11-20）：`SPEC-FILES-DURABILITY-LANDING-20261120`（Wilson 2026-11-20 經 NG0 轉達「C＝先落版規格、再開 CR-10」）—近日 untracked 規格/研究/決策檔以**顯式路徑**落版（禁 `git add -A`、commit 前對 staged 路徑名 secret-scan=clean、保留他 writer 無關 dirty 不掃入），commit `a6036c7`（17 檔、1823+）。檔單：`SPEC-LTCS-MASTER-v3`、`SPEC-SUBSYSTEMS-esis-family`、`CHANGE-REQUESTS-ltcs-ng`、`AUTO-DEV-BLUEPRINT`、`HANDOFF-ltcs-ng-autodev`、`docs/decisions/DEV-FLOW-RISK-TIER-20261119`、`docs/research/`（ESIS-GAP-RAMP／GLOBAL-HIS／GLOBAL-LIS／GLOBAL-LTC／LTC-MANUAL-CRAWL／REAL-SYSTEM-CRAWL-SUPPLEMENT／REAL-SYSTEM-PARITY-dayCare／VOICE-ASSISTANT）、`docs/research/gov-public/`（GOV-SOURCES-EXTRACT／TRACKING）、`docs/FUNCTIONAL-DOMAIN-ROADMAP`。🔴 PII 閘（控制中樞獨立掃全檔）：無真人姓名/身分證號/電話/email 原值，命中者皆欄位結構＋enum；研究檔已自將「租賃/給付價格」欄位標 🔴 未抽取（符合永不抽價格表紅線），唯 GOV-EXTRACT 含一條公開法規門檻「輔具購置<5,000 元」＝公開附表四之一規則、非給付價格表。`acceptance.manifest.incident.json` 未納入（incident 產物保留）。

補錄（2026-11-20）：`LEDGER-CATCHUP-CR09-TO-CR18-20261120`—通知紀錄自 11-17 CR-02/03 後落後約 20 commit，本筆以 git log 為準補登既有實際 commit（不逐 CR 重述、不另宣稱全案完成，殘留依各 CR 自身 residual）：CR-18 去識別/PII 加密 R1→R2.4（`c1c72da`→`8eaf788`，含 pii-unmask/encrypt-transform 多輪集中對抗審退修）、CR-13 個案主檔深欄位＋RelatedPerson（`79fbc86`，升審`ae83111`/退修`ab78f79`）、CR-14 系統公告特權雙鎖（`5b80a9d`→`834ee8f`）、CR-15 片語庫（`e3fd5cd`）、CR-11/12 服務紀錄退修（`72734bf`）、CR-17 意外事件單（`49d0a66`→`67cd3d2`）、4 模組接線 phrase/announcement/estamp/classspace 進 AppModule（`a3edbfc`）、CR-09 評估量表逐題計分（packet `587c0cf`→交付 `34dd9e2`，雙驗收通過）。各 lane 下一安全交接點以本登記對齊。CR-09 整合/接線與 CR-10 給付碼目錄另批次。
