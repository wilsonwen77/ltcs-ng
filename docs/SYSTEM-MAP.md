# LTCS-NG 現行系統地圖（權威維護版）

> 版本：2026-11-01｜狀態：差異基線已建立、垂直流程施工中｜維護者：控制中樞（單一寫者）
> 本檔是「現行系統地圖」唯一入口，不取代 `MODULE-MATRIX.md`（施工藍圖）、`PROGRESS.md`（進度日誌）或舊系統盤點。
> 盤點基準：Git HEAD `99666336130152c2e21352ccb9f65c61f122de85`；原始 238 模組逐筆基線見 `docs/evidence/original-parity-baseline-20261101.md`。

> **2026-11-02 交付規則更新（SPEC v2.5）**：238 個原始模組只作 parity 基線；實際施工與驗收改以 `docs/FUNCTIONAL-DOMAIN-ROADMAP.md` 的功能域波次為單位。第一波五模組須先完成正式 deployment closure，後續依波次推進；金流／申報／薪資／法定通報仍是獨立紅線。

## 1. 一頁總覽

| 層 | 現行內容 | 主要證據 | 狀態 |
|---|---|---|---|
| 舊系統 | HomeCare 88、DayCare 75、LiveCare 75，共 238 個登入後模組 | `D:/life/LTCS-inventory/06_全系統模組地圖.md`、`parsed/all_modules.json` | 來源盤點 |
| 新系統 UI | React Router；登入、儀錶板、個案、評估、照護計畫、排班、藥品、服務、交班、安全、統計等入口 | `frontend/src/App.tsx` | 已接線與持續擴充 |
| 新系統 API | NestJS backend；目前 51 個 domain 目錄、controller 分布於各 domain | `backend/src/**` | 多數已有測試；正式整合仍分批驗收 |
| 資料邊界 | FHIR-first；租戶隔離、病人範圍、Idempotency、write-pipeline 去敏 | `SPEC-BASELINE.md`、`MODULE-MATRIX.md`、各 domain spec | 部分已驗證 |
| 外部系統 | HAPI FHIR、Keycloak/SMART、OCR 本地 artifact、官方 FHIR IG validator、政府申報介接 | `infra/`、`docs/` | 多項仍為整合待辦 |

## 2. 角色／UI／API／FHIR 對照

| 使用者角色／工作情境 | UI 入口 | 後端 domain／代表 API | FHIR 資源 | 相依批次 | 目前狀態／證據 |
|---|---|---|---|---|---|
| 機構管理者／登入與租戶 | `/login`、`/dashboard`、`/personnel`、`/org-roles` | `auth`、`tenant`、`organization`、`personnel`、`practitioner-role` | Practitioner、PractitionerRole、Organization | B0–B1 | 人員頁已同步六類並顯示 lifecycle 狀態；Organization 前後端已接服務類型 enum（可複選/顯示 canonical extensions）；正式 Keycloak scope 待驗 |
| 照護人員／個案主檔 | `/cases`、`/cases/:id`、`/intake` | `intake`、`fhir`、`dashboard` | Patient、RelatedPerson、EpisodeOfCare | B1–B2 | 已有前端與 API；需持續驗跨租戶／病人界線 |
| 照護人員／評估與照護計畫 | `/cases/:id/assess`、`/assessment-results`、`/careplan`、`/careplan-view` | `assessment`、`careplan` | Questionnaire、QuestionnaireResponse、Observation、CarePlan、Goal、Task | B3–B4 | canonical 34/34 已登記；28 項題目／臨床門檻仍是 residual |
| 排班／調度人員 | `/cases/:id/schedule`、`/appointment-board`、`/transport-board` | `appointment`、`appointment-stats`、`transport` | Schedule、Slot、Appointment、Encounter、Location | B5 | 預約衝突已改原子鎖票法；需新鮮整合驗收 |
| 護理／藥事人員 | `/medication`、`/cases/:id/medication`、`/cases/:id/medication-administration` | `medication`、`medication-request`、`medication-statement`、`medication-administration` | Medication、MedicationRequest、MedicationStatement、MedicationAdministration | B6 | 冪等與前端競態已修；真 HAPI、電子簽核、掃碼仍待 |
| 照護人員／日常紀錄 | `/cases/:id/service-records`、`vital-signs`、`nutrition`、`hygienes`、`eliminations`、`fluid-intakes`、`glucoses` | `service-record`、`vital-signs`、`nutrition-order`、`hygiene`、`elimination`、`fluid-intake`、`glucose` | Procedure、Observation、NutritionOrder | B6 | 多數已有 domain 測試與前端入口 |
| 照護人員／安全與品質 | `/cases/:id/allergies`、`conditions`、`immunizations`、`wounds`、`falls`、`restraints`、`pain`、`devices`、`safety-board` | `allergy`、`condition`、`immunization`、`wound`、`fall`、`restraint`、`pain`、`device`、`flags` | AllergyIntolerance、Condition、Immunization、Observation、DeviceUseStatement、Flag | B5–B6 | 多數已建；醫囑連動、通報等 L 級功能未閉合 |
| 單位主管／跨住民看板 | `/handover-board`、`/location-board`、`/statistics` | `handover`、`handover-task`、`location`、`service-stats` | Communication、Task、Flag、Measure/MeasureReport | B5、B9 | 看板與服務統計已接線；需權限及整合批測 |
| 機構申報／財務 | `/cases/:id/charge-items` | `charge-item`、`claims`、`inventory`、`menu` | ChargeItem、Claim、Invoice、InventoryItem | B7–B8 | 僅草稿與格式驗證；金額、申報、政府上傳刻意未做 |

## 3. 目前前端路由範圍

來源為 `frontend/src/App.tsx`；受保護路由統一經 `RequireAuth`。主要群組：

- 登入／首頁：`/login`、`/`、`/dashboard`
- 個案主流程：`/intake`、`/cases`、`/cases/:id/*`
- 照護與臨床：`assess`、`careplan`、`health`、`assessment-results`、`vital-signs`、`nutrition`、`allergies`、`conditions`、`immunizations`、`wounds`、`falls`、`restraints`、`pain`、`devices`
- 用藥與服務：`medication`、`medication-administration`、`service-records`
- 機構與營運：`personnel`、`org-roles`、`inventory`、`menu`、`statistics`
- 跨住民看板：`handover-board`、`safety-board`、`location-board`、`appointment-board`、`transport-board`

完整路由以原始碼為準；新增路由必須在本檔 §2 補上角色、API、FHIR、批次與驗收證據。

## 4. 後端 domain 盤點

目前 `backend/src/` 目錄包含：`allergy`、`appointment`、`appointment-stats`、`assessment`、`auth`、`bed-assignment`、`careplan`、`charge-item`、`claims`、`condition`、`dashboard`、`device`、`elimination`、`fall`、`fall-stats`、`fhir`、`flags`、`fluid-intake`、`glucose`、`handover`、`handover-task`、`health`、`hygiene`、`immunization`、`intake`、`inventory`、`location`、`medication`、`medication-administration`、`medication-request`、`medication-statement`、`menu`、`nutrition-order`、`organization`、`pain`、`personnel`、`practitioner-role`、`reposition`、`restraint`、`service-record`、`service-stats`、`tenant`、`transport`、`vital-signs`、`wound`、`wound-stats`。

這是原始碼盤點，不等於每個 domain 都已完成正式環境整合；正式狀態以 `MODULE-MATRIX.md`、各測試與交付 manifest 為準。

## 5. 批次與交付狀態

| 批次 | 範圍 | 地圖判定 | 主要未閉合項 |
|---|---|---|---|
| B0 | FHIR IG、租戶隔離、SMART | 🟡 | 官方 validator、正式 Keycloak scope |
| B1–B2 | 機構、人員、個案、床位 | 🟢 部分真 HAPI 已驗證 | 法規角色模型、其餘未選取矩陣 |
| B3 | 34 個評估 canonical | 🟢 結構完成／🟡 臨床未完成 | 28 個官方題項與臨床門檻、官方 L2 |
| B4 | CarePlan／Goal／Task | 🟢 部分真 HAPI 已驗證 | 評估到計畫完整串接、其餘矩陣 |
| B5 | 排班、交通、交班、安全看板 | 🟢 部分真 HAPI 已驗證 | 其餘批次與正式權限整合 |
| B6 | 服務、用藥、日常照護 | 🟢 部分真 HAPI 已驗證 | 電子簽核、掃碼、OCR 正式部署邊界 |
| B7–B8 | 金流、申報、薪資、通報 | 🔴 | Wilson 紅線、官方碼表、外部介接，禁止自行完成 |
| B9 | 統計、報表、評鑑 | 🟢 MeasureReport 真 HAPI 案例已驗證 | 28 個官方評估題項、官方 L2、其餘矩陣 |

## 6. 法規與人員分類差距

現行全國法規資料庫《長期照顧服務人員訓練認證繼續教育及登錄辦法》修正日期為民國 115 年 3 月 17 日；第 2 條列出六類：

1. 照顧服務人員
2. 居家服務督導人員
3. 專業服務人員
4. 照顧管理人員
5. 社區整合型服務中心個案管理人員
6. 其他中央主管機關公告之人員

目前程式已對齊 v2.4 六類白名單與資格生命週期記錄骨架；`POST /personnel/:id/lifecycle` 可在事件日起 30 日內將 Practitioner 設為 inactive 並留存離職／死亡事件。仍保留 **🟠 法規對照差距**：附件一細格、Level II/III、第6類正式公告碼、政府通報外送與排班撤派尚未完成；不得把此記錄端點當成正式政府申報。

法規來源：<https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=L0070045>（第 2 條，修正日期 2026-03-17）。

## 7. 驗收證據與責任欄

| 證據／責任 | 現況 |
|---|---|
| 規格來源 | `SPEC-BASELINE.md`、`MODULE-MATRIX.md`、各 SPEC；本檔只做交叉索引 |
| 進度來源 | `docs/PROGRESS.md`；目前文件日期落後於最新 Git 提交，需更新 |
| 測試 | 各 domain Jest／frontend Vitest；本檔不把單元綠燈宣稱為正式整合完成 |
| 真 HAPI | `backend/test/integration.hapi.spec.ts`：39 passed／1 skipped；skipped 為 Gate6 `$export` 紅線 |
| OCR 隱私 | `infra/ocr-worker/test/redis-no-phi.integration.test.ts` 真 Redis 1 passed；正式金鑰／volume／部署仍待 |
| 最終交付 | 工作樹乾淨；仍缺 delivery manifest、QF final gate 與正式部署收據 |
| Owner | 控制中樞負責地圖與登記；各 lane 對其模組提供測試／整合收據；Wilson 負責 L 級紅線與法規裁決 |

## 8. 維護規則

1. 新增或變更 UI 路由、backend domain、FHIR 資源、批次狀態時，先更新本檔，再更新對應規格／進度來源。
2. 本檔不複製 238 個舊模組明細；舊模組明細維持在 `LTCS-inventory/06_全系統模組地圖.md`。
3. 狀態只可標示「已提交／部分／缺口」並附證據路徑；沒有真 HAPI、官方 validator 或 final gate 證據不得標成正式完成。
4. 法規、人員分類、金流、政府上傳、臨床簽核等 L 級事項不得由地圖自動授權施工。

## 9. 垂直流程施工入口（2026-11-01）

1. 開案 → 評估 → 照護計畫 → 排班：以 `intake`、`assessment`、`careplan`、`appointment` 串成一次輸入，必須 readback、權限與錯誤證據齊全。
2. 床邊服務 → 給藥／照護紀錄 → 交班 → 品質統計：共用個案 opaque id，避免重複輸入；統計不得繞過病人／租戶隔離。
3. 服務執行 → 申報準備 → 審核回覆：目前只允許非金額、非官方碼的準備投影；正式申報仍是紅線待裁。

其他 AI 接手前置：先讀差異基線、設計規格、施工計畫與 DOC-REGISTRY；不得把「部分完成」改標為完成，也不得接入未核准健保碼、金額或政府 API。
