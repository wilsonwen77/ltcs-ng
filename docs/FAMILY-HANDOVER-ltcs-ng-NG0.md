# 家族交接文件 — 長照 ltcs-ng（代號 NG0）

> 對象：未來接手長照的新主攻端（人或 AI）。一頁看懂：我是誰、規格在哪、我負擔什麼、Wilson 還沒完成什麼、現在做到哪、怎麼跟家族另兩套系統對接。
> 版本：v1.0｜建立：2026-11-07 台北｜維護：長照控制中樞（NG0）
> 北極星：**好用、便利、真實服務**；iPad 優先（未來多在平板操作）。
> 本檔是「家族對接視角」的交接摘要，不取代 `docs/SYSTEM-MAP.md`（現行系統地圖）、`docs/MODULE-MATRIX.md`（施工藍圖）、`docs/PROGRESS.md`（進度日誌）。

---

## 0. 家族三系統與代號

| 代號 | 系統 | 一句話角色 | repo 根 |
|---|---|---|---|
| **NG0** | ltcs-ng（長照） | **家族 FHIR 中樞（hub）＋長照主控平台**：單一真實來源、逐物件授權、fail-closed | `D:/life/ltcs-ng` |
| **LC1** | location（定位平台） | 室內+室外定位＋資產位置/盤點/交接（RTLS） | `D:/location` |
| **PQ2** | PLE-Q | 遠距醫療平台（遊戲/體適能是其中一項）＋醫療器材硬體連接與數據 | `D:/pleq` |

跨 session 訊息開頭帶代號，例如 `[NG0→LC1]`。

---

## 1. 我是誰（NG0 的角色）

- **家族 hub**：家族資料流一律經長照中樞中轉（hub-mediated、**禁 N×N 點對點**）；消費方經 hub 讀、逐物件授權、fail-closed。
- **身分單一真實來源**：住民＝FHIR `Patient`、照服員/護理/專業人員＝`Practitioner`+`PractitionerRole`（法規六類）、家屬＝`RelatedPerson`、機構＝`Organization`。
- **asset_id↔subject 解析權**：定位只送 opaque `asset_id`，**由誰（哪位住民/人員）持有該標籤的解析只在長照 hub**。
- **資料主權切分**：位置/座標→LC1；人員/機構主檔＋asset_id↔subject 對映→NG0；生理/姿態/醫材數據→PQ2。

---

## 2. 我的規格在哪（文件索引）

| 類別 | 路徑 | 說明 |
|---|---|---|
| 文件唯一索引 | `docs/DOC-REGISTRY.md` | 所有規格/日誌/狀態正式路徑的總表，新增文件前先查 |
| 現行系統地圖 | `docs/SYSTEM-MAP.md` | 角色↔UI↔API↔FHIR 對照、批次狀態（權威入口） |
| 規格基線 | `SPEC-BASELINE.md` | 規格凍結基線（v2.4/v2.5） |
| 施工藍圖 | `docs/MODULE-MATRIX.md` | 模組矩陣與驗收 |
| 功能域路線 | `docs/FUNCTIONAL-DOMAIN-ROADMAP.md` | 238 原始模組收斂成波次 |
| 進度日誌 | `docs/PROGRESS.md` | 每輪一行 Living Status |
| 工作法補充 | `docs/WORKFLOW-11.md` | 全域 11 條的本專案差異 |
| 授權 intent | `.claude/intent/ACTIVE.md` | program-envelope 持續開發授權 |
| **對接契約 A** | `docs/design/CONTRACT-A-PLEQ-ltcs-ng-FHIR-mapping-v1.0.md` | PLE-Q↔長照 FHIR 映射，**已凍結** canonical `403c4046` |
| **對接契約 B** | `docs/design/CONTRACT-B-location-federation-v1.0.md` | 三方定位聯邦，**已凍結** canonical `b19e6dd6` |

- 技術棧：前端 React 18.3 + TypeScript 5.6 + Vite（vitest）；後端 NestJS BFF；外部 HAPI FHIR + PostgreSQL + Keycloak/SMART。
- 自家 CodeSystem：`https://fhir.ltcs-ng.tw/CodeSystem/*`。
- repo 基線 commit：`7b0c9232…`。

---

## 3. 我負擔哪些能力（已建、可對外）

| 能力域 | FHIR 資源 | 後端 domain | 狀態 |
|---|---|---|---|
| 身分/機構/人員 | Patient、RelatedPerson、Practitioner、PractitionerRole、Organization | intake、personnel、practitioner-role、organization、tenant、auth | ✅ 骨架已建；人員六類+生命週期已接 |
| 個案主流程 | Patient、EpisodeOfCare | intake、fhir、dashboard | ✅ 開案→評估→計畫→排班 UI 串接 |
| 評估/照護計畫 | Questionnaire、QuestionnaireResponse、Observation、CarePlan、Goal、Task | assessment、careplan | 🟡 34 canonical 結構完成；28 官方題項/臨床門檻未完成 |
| 排班/交通 | Schedule、Slot、Appointment、Encounter、Location | appointment、transport、bed-assignment | 🟡 原子鎖票法已修；排車接送已有 |
| 用藥/藥事 | Medication、MedicationRequest/Statement/Administration | medication*、pharmacy-workbench | 🟡 冪等/競態已修；真 HAPI/簽核/掃碼待 |
| 日常照護紀錄 | Procedure、Observation、NutritionOrder | service-record、vital-signs、nutrition-order、hygiene、elimination、fluid-intake、glucose、reposition | 🟡 多數 domain 測試+前端入口已建 |
| 安全與品質 | AllergyIntolerance、Condition、Immunization、Observation、DeviceUseStatement、Flag | allergy、condition、immunization、wound、fall、restraint、pain、device、flags | 🟡 多數已建；醫囑連動/通報 L 級未閉 |
| 跨住民看板 | Communication、Task、Flag、MeasureReport | handover、handover-task、location、service-stats | 🟡 看板/統計已接線 |
| 資產（輔具登記） | Device、DeviceUseStatement | device、inventory | 🟡 **只有輔具登記骨架+庫存異動**；full asset 系統 Wilson 裁定保留未建 |
| 定位告警 | Flag（category=safety） | location、flags | ✅ Flag-based 定位告警看板已建（支撐 Contract B phase1） |
| 可靠性傳輸層 | — | `reliability/**`（BullMQ+Redis） | ✅ durable 排程/outbox/retry/DLQ 已建測 |
| 去識別 | — | write-pipeline DEID | ✅ opaque patient id、影像不出機、名字去敏 |

---

## 4. Wilson 還沒完成的（紅線 / NOT-BUILT / 殘留）

### 4a. L 級紅線（必須 Wilson 授權才能動）
- 🔴 四包錢**金流計算/請款/申報送件**（官方碼表/費率只做唯讀參考與骨架，不送件）
- 🔴 **政府申報與上傳**、薪資、法定意外通報
- 🔴 官方評鑑**配分/題數**（dense CJK 掃描表 OCR 不可靠、止損；結構核心已捕獲）
- 🔴 正式部署、對外發送/發布

### 4b. 家族對接的 NOT-BUILT 大門（凍結契約≠已開通，皆 L 級待 Wilson）
- 🔴 **長照 asset_id↔subject 解析元件**（對映表+解析端點；schema+隱私 L 級）— 家族聯邦的關鍵橋樑
- 🔴 **長照 SMART-on-FHIR / OIDC 授權伺服器 + 分項 Consent**（外部 App 持 token 安全讀寫的前提）
- 🔴 LC1 側 FHIR egress gateway（對方待建）

### 4c. 一般殘留（可做、非紅線）
- 🟠 真 HAPI 全矩陣 E2E（多數模組繼承共用攔截器保護，但缺專屬 E2E 活證）
- 🟠 評估 28 官方題項與臨床門檻、官方 L2 validator
- 🟠 QF final gate、delivery manifest、正式部署收據

---

## 5. 目前開發進度（批次視角）

依 `SYSTEM-MAP.md §5` 與 `FUNCTIONAL-DOMAIN-ROADMAP.md`：

| 批次/波次 | 範圍 | 狀態 |
|---|---|---|
| B0 | FHIR IG、租戶隔離、SMART | 🟡 官方 validator / 正式 Keycloak scope 待 |
| B1–B2 | 機構、人員、個案、床位 | 🟢 部分真 HAPI 已驗證 |
| B3 | 34 評估 canonical | 🟢 結構 / 🟡 臨床未完成 |
| B4 | CarePlan/Goal/Task | 🟢 部分真 HAPI 已驗證 |
| B5 | 排班、交通、交班、安全看板 | 🟢 部分真 HAPI 已驗證 |
| B6 | 服務、用藥、日常照護 | 🟢 部分真 HAPI 已驗證；簽核/掃碼/OCR 部署邊界待 |
| B7–B8 | 金流、申報、薪資、通報 | 🔴 Wilson 紅線 |
| B9 | 統計、報表、評鑑 | 🟢 MeasureReport 真 HAPI 案例已驗證；官方配分待 |

- 第一波五模組（用藥、菜單、倉儲、照顧者支持、輔具登記）🟡 收尾中，須先完成正式 deployment closure 再開下一波。
- C-01 伺服器端逐物件授權：✅ 已實作+Codex 多輪審過（生產級 RS256/JWKS token 驗證待正式 IdP）。
- C-02 可靠性骨幹：✅ 已建測（告警升級對象/管道、部署保證待 Wilson/部署決策）。

---

## 6. 家族對接設計（邊界 / 功能歸屬 / 串接）

### 6a. 兩份已凍結契約（ground truth）
- **Contract A**（PQ2↔NG0）：6 項體適能指標→FHIR Observation（category=activity|exam 非 vital-signs、不寫 Condition、只送去識別數值）。canonical `403c4046`、PQ2 凍結 commit `0102745`。
- **Contract B**（三方定位聯邦）：長照當 hub；定位只送 opaque asset_id、解析在 hub；phase1=FHIR Flag（fall/bed-exit/zone-exit/wander-out，category=safety）；phase2=Location+Observation（v1.1）。canonical `b19e6dd6`、LC1 凍結 commit `7ef47ca`、長照 frozen `41bf176`。

### 6b. 「設備/器材」三面拆分（Wilson 2026-11-07 裁定）
| 面向 | 歸屬 | 內容 |
|---|---|---|
| 身分與照護綁定 | **NG0** | FHIR Device 註冊、綁住民 DeviceUseStatement、輔具登記 |
| 實體位置/盤點/交接 | **LC1** | RTLS 位置、盤點 session、班別交接單 |
| 硬體連接/遙測數據/分析 | **PQ2** | 醫療設備硬體連結、數據總整理、後續分析/建議（超出已凍 Contract A → 走 v1.1；需查國際規格） |

### 6c. asset_id 命名空間（已解）
- LC1 的 T12 盤點 asset_id 與 Contract B 的人身標籤 asset_id **同一命名空間（platform.assets.id）、語意不同**。
- 解法：**LC1 發射端**用 T06 bindings 的 `subject_kind` 過濾（none 不發 federation event）＋**NG0 接收端 fail-closed**（asset_id 查無 subject binding 一律丟棄不猜）。不動凍結契約。

### 6d. 「勾選式接入」（Wilson 要求，待與 LC1 定技術實現）
- 長照 UI 以 feature flag 控制顯示哪些 LC1 能力；**只接需要的部分**（例：明房/床位接；協助政府防衛/申報類不進長照介面）。
- 技術實現（feature flag / capability negotiation）待 LC1 回覆後寫入邊界契約。

### 6e. 其餘已對齊邊界
- 場域：行政語意（機構→樓層→房間→床位）NG0 權威；RTLS zone/floor/boundary 幾何 LC1 權威；用 Location.identifier↔zone_id crosswalk。
- 事件：LC1 push、NG0 ingest，走 hub。
- 租戶：LC1 `installation_id+tenant_id` ↔ NG0 `_security` server-stamp tenant，hub 持有 crosswalk。
- 紅線：真名/原始座標不出 LC1；不寫 Condition；臨床判讀留照護端；PQ2 永不拿 asset_id↔真名。

---

## 7. 上層治理（待三方討論、向 Wilson 報）

- Wilson 提議：應有一層**獨立在三系統之上**的治理/編排層（管三方整合）。
- 待討論：誰做、放哪、**是否開一個新的 session** 專責家族整合治理。
- NG0 立場（建議，非定論）：契約 canonical 已在長照 repo、且 Contract B governance 定 hub 持有，故**整合 spec 單一權威文件由 NG0 持有**、三方各自 repo 做 adapter、不互寫對方 repo。上層治理可開一個獨立「家族整合治理 session」，NG0 提供 canonical、三方對等提供 adapter 章節（以訊息交付、不跨 repo 寫）。

---

## 8. 接手前置（新主攻端必讀順序）

1. 本檔 → `docs/DOC-REGISTRY.md` → `docs/SYSTEM-MAP.md`
2. 兩份契約 A/B（確認帳本 sha256 一致）
3. `.claude/intent/ACTIVE.md`（授權範圍）、`SPEC-BASELINE.md`
4. 不得把「部分完成」標為完成；不得接入未核准的健保碼、金額或政府 API。
