# 家族整合決議記錄（DECISION-LOG）

- 建立日：2026-11-07（台北）
- 維護者：GOV0
- 格式：時序記錄；每則含日期、決議、依據、衍生工作

---

## 2026-11-07 — GOV0 session 成立與第一輪決議（15 條）

### DL-20261107-01｜GOV0 session 成立

**決議：** 在 NG0/LC1/PQ2 三系統之上成立「家族整合治理 session」，代號 **GOV0**，身分為**受約束的 registry owner**。

**依據：** Wilson 2026-11-07 親自拍板；Codex 整合評估結論建議治理 owner 獨立於 NG0 runtime writer。

**衍生：** 建立 `docs/family-integration/`（GOV0 唯一 writer）；OP-8 進行中。

---

### DL-20261107-02｜代號制

**決議：** 四方代號 **NG0 / LC1 / PQ2 / GOV0**；跨 session 訊息開頭一律帶 `[來源代號→目標代號]`。

**依據：** 本輪 §4-1。

**衍生：** 所有未來 SendMessage 遵循此格式。

---

### DL-20261107-03｜Device 三面拆分

**決議：** 同一實體設備 = 一個 physical device，三責任面各持 operational projection：
- **身分面** → NG0（canonical Device.id、照護綁定、輔具登記）
- **位置面** → LC1（實體位置、盤點、交接）
- **硬體面** → PQ2（連線、遙測、分析）

**不讓單一系統「擁有整台設備」。**

**依據：** Wilson 2026-11-07 裁定 + Codex 補充。

**衍生：** OP-9（多重投影細化）進 v1.1 companion；SYSTEM-RESPONSIBILITY-MATRIX §2 落地。

---

### DL-20261107-04｜PQ2 重新定位

**決議：** PQ2 主軸 = **遠距醫療平台**。遊戲是其中一項（對象：肌少症／漸凍症 ALS／失智／帕金森）；新功能**廣場舞**（老師示範 → 骨架存參數 → 卡通人物模擬）；內容多參考**寶可夢**。

**紅線：** 廣場舞涉相機/MediaPipe = PQ2 信封內 Wilson **已暫停紅線**，須另案 SLICE + 臨床 owner + 資料核准。

**依據：** 本輪 §4-3。

**衍生：** PQ2 session 自行推進；GOV0 不介入產品碼。

---

### DL-20261107-05｜醫材硬體數據模組歸 PQ2

**決議：** 醫材硬體連接 + 遙測 + 分析 → **PQ2**（OP-13）。依 FHIR Device / DeviceMetric / Observation + IEEE 11073 PHD + Continua；DeviceMetric（能力/設定）與 Observation（時點值）**分開 resource**；分析結果與原始 Observation **分開 resource**。

**狀態：** 此模組屬 PQ2 現行規格之**非目標**、L 級跨範圍擴張。

**依據：** 本輪 §4-4；Codex 補充。

**衍生：** 🔴 OP-13 待 Wilson 擴規格 + 法規分類 + 新 intent。

---

### DL-20261107-06｜LC1 定位 — 室內銜接室外 + 資產管理 + 勾選式接入

**決議：**
- LC1 覆蓋**室內 + 室外**定位 + 資產管理
- **勾選式接入**：長照打勾才接、只接需要部分
- UI 風格：寶可夢尋寶地圖樣式
- VR 方向自研
- 新 capability：
  - `ltcs.cap.staff-transport`（排車接送）—— OP-10
  - `ltcs.cap.bed-occupancy-realtime`（明房即時佔用，LC1 → NG0 感測、NG0 併進床位視圖）—— OP-11

**依據：** 本輪 §4-5。

**衍生：** OP-10、OP-11 進 capability manifest v1.1 草案。

---

### DL-20261107-07｜勾選式邊界紅線

**決議：** 政府防衛／申報類**永不進長照介面**（manifest `red_line: true` / `forbidden_tenants`）。
red_line 能力要在 **server-side allowlist 根本不存在可啟用路徑**。
**UI 隱藏只是體驗防護、非安全控制。**

**依據：** 本輪 §4-6。

**衍生：** 落地至 capability manifest 紅線五層（OP-14）。

---

### DL-20261107-08｜asset_id 命名空間（OP-1）— 採解法 A + Codex 退修

**決議：** 採**解法 A**：LC1 發射端 T06 bindings `subject_kind` 過濾 + NG0 接收端 fail-closed。

**Codex 退修補強（須納入 v1.1 companion）：**
- Binding 有 `valid_from` / `valid_to` + version
- asset_id **不可重用**；重用產生新 generation
- Resolver 以「**事件發生時間**」解析
- 無法確定歷史 binding → **quarantine**，不丟給別 subject

**依據：** 本輪 §4-7；Codex 整合評估。

**衍生：** OP-1 🟡 進行中、擋 Contract B v1.1。

---

### DL-20261107-09｜Capability manifest 採方案 C + 紅線五層（OP-7 + OP-14）

**決議：** LC1 單寫版本化 manifest；NG0 hub 側 `(tenant_id, capability_key, enabled)` 訂閱表 + ingest fail-closed。

**紅線五層：**
1. LC1 CI schema CHECK
2. NG0 讀 manifest 過濾
3. Subscription 只接已啟用
4. 執行期 policy check（每事件依 tenant/capability/purpose/subject type）
5. 路由後驗證（寫 FHIR 前查 destination/resource/scope/forbidden）
+ 稽核與可重放證據

**交付路徑：** Contract B v1.1 companion。manifest sha256 進帳本。

**依據：** 本輪 §4-8。

**衍生：** OP-7、OP-14 進 v1.1 companion 草案。

---

### DL-20261107-10｜location-safety-event CodeSystem URI

**決議：** URI = `https://fhir.ltcs-ng.tw/CodeSystem/location-safety-event`；phase1 四碼 `fall`／`bed-exit`／`zone-exit`／`wander-out`；`sos` → v1.1。

**依據：** NG0 2026-11-07 拍板；本輪 §4-9。

**衍生：** 記入 `CANONICAL-CONTRACT-REGISTRY.md §3.1`。

---

### DL-20261107-11｜場域語意分工

**決議：**
- 行政語意（機構 → 樓層 → 房間 → 床位、FHIR Organization/Location/bed-assignment） → **NG0 權威**
- RTLS zone / floor / boundary 幾何 → **LC1 權威**
- 用 `Location.identifier` ↔ `zone_id` crosswalk

**依據：** 本輪 §4-10。

**衍生：** 落地於 SYSTEM-RESPONSIBILITY-MATRIX §4。

---

### DL-20261107-12｜租戶對應與路由

**決議：**
- LC1 `installation_id + tenant_id` ↔ NG0 `_security` server-stamp tenant
- hub 持有 crosswalk
- 路由 **hub-mediated、禁 N×N 點對點**

**依據：** 本輪 §4-11。

**衍生：** 落地於 SYSTEM-RESPONSIBILITY-MATRIX §5；DL-20261107-13 強調的拓撲前提。

---

### DL-20261107-13｜隱私合流（Codex 強調）

**決議：** 去識別 asset_id ≠ 低風險；三方遵守以下邊界公式：

```
tenant → purpose → subject scope → resource scope → time validity → consent → action
```

**配套：**
- purpose limitation
- 時空精度降級（低 purpose → 粗網格 / 粗時間窗）
- Consent 撤銷即時性 + 既有資料處置
- break-glass 審核
- location + medical telemetry join policy（**預設不得跨域合併**）
- export / bulk / analytics / cache / log / DLQ 同套 tenant + Consent

**依據：** Codex 整合評估；本輪 §4-12。

**衍生：** OP-3 / OP-4 / OP-15 形成「🔴 待 Wilson」紅線束。

---

### DL-20261107-14｜拓撲與事件分級

**決議：** NG0 邏輯唯一 hub、實作拆五個可獨立退化模組：**ingress / policy / resolver / outbox / projection**。

**事件分級：**
- **安全事件**（fall/bed-exit 等） → 同步
- **盤點 / 位置** → 非同步

**每事件必帶：** `event_id` / `occurred_at` / `received_at` / `source_version` / `idempotency_key` / 重送次數 / 處置狀態。

**依據：** Codex 補充；本輪 §4-13。

**衍生：** 落地於 SYSTEM-RESPONSIBILITY-MATRIX §7；OP-16（去重/遲到/重放/亂序）。

---

### DL-20261107-15｜體驗層隔離

**決議：** VR / 廣場舞 / 遊戲 / 寶可夢地圖屬**體驗層**，**不得反向污染**核心照護與安全契約。

**依據：** Codex 強調；本輪 §4-14。

**衍生：** 落地於 SYSTEM-RESPONSIBILITY-MATRIX §8。

---

## 2026-11-07 — Codex 整合總評估三大關鍵待決（§5，標記待 Wilson 裁）

### DL-20261107-C1｜Resolver / Consent / SMART-OIDC / join policy 誰持有

**提案：** NG0 **實作**、GOV0 **定政策**。

**狀態：** 🔴 待 Wilson。

**關聯 OP：** OP-3 / OP-4 / OP-15。

---

### DL-20261107-C2｜治理 owner 獨立於 NG0 runtime writer

**提案：** 治理 owner 獨立於 NG0 runtime writer、但**不新增平行施工 session**；NG0 暫代受約束 registry、不能單方改 Contract A/B。

**狀態：** 🟢 **RESOLVED → 方案 B**（詳見 DL-20261107-C2-RESOLVED）。舊狀態「🟡 滿足結構要求」被取代、結構層面要求物理獨立。

**關聯 OP：** OP-8（已滿足）、**OP-17（GOV0 獨立 repo 搬遷，新開）**。

---

### DL-20261107-C3｜Contract B v1.1 先凍再開施工

**提案：** Contract B v1.1 必須先凍以下項目、才能開跨系統施工：
- binding version
- 事件去重
- 時間有效性
- 撤銷機制
- DeviceMetric-Observation 對應
- phase2 Location 映射

**狀態：** 🟠 companion 草案中（OP-1 / OP-5 / OP-9 / OP-15 / OP-16 聚合）。

**關聯 OP：** 如上。

---

## 整體狀態（本輪收尾）

- 已凍契約：Contract A v1.0、Contract B v1.0
- 待凍：Contract B v1.1 companion
- 紅線 OP（🔴 待 Wilson）：OP-2 / OP-3 / OP-4 / OP-13 / OP-15
- GOV0 M1 里程碑：**本次 commit 完成**
- GOV0 M2 使命：協調三方把 v1.1 companion 框好、等 Wilson 開 integration intent 再進施工

---

## 2026-11-07 — C2 架構裁定（Wilson 當場拍板方案 B、由 NG0 轉達）

### DL-20261107-C2-RESOLVED｜GOV0 真正獨立（方案 B）

**依據：** NG0 session 2026-11-07 回信 `D:/life/ltcs-ng/docs/FAMILY-REPLY-NG0-TO-GOV0-20261107.md` §三轉達 Wilson 當場拍板。NG0 自述「經 Wilson 同意才發此訊息」。

**提案來源：** Codex 整合評估②（治理 owner 獨立於 NG0 runtime writer）；NG0 從 README §3/§7/§0.5 確認「職責分離 ✅ 達到、物理獨立 ❌ 未達」。

**裁定內容：** 採**方案 B — GOV0 真正獨立**
- GOV0 應移出 NG0 repo（現 `D:/life/ltcs-ng`）
- 建立 GOV0 **自己的 repo + 自己的 intent**
- 與 NG0 徹底切開、杜絕「NG0 把自身需求當家族標準」

**跨 session 轉達性質（GOV0 自我約束）：** 本條依 peer（NG0）轉達 Wilson 口頭裁定記入。**搬遷動作本身屬 L 級架構操作、紅線**；GOV0 本輪僅記決議、不啟動搬遷。搬遷啟動需 Wilson **直接**對 GOV0 session 下達指令（而非 peer 轉達），才合規 QF-03a「只有 Wilson 的直接 user message 授權」。

**搬遷執行者與邊界（NG0 立場、GOV0 採納）：**
1. 搬遷屬 **GOV0/Wilson 工作**，不在 NG0 scope；NG0 不代建、不代搬
2. 搬遷完成前：`docs/family-integration/**` 仍是 GOV0 single writer，NG0 絕不寫入
3. 搬遷完成後：兩 repo 跨界協議改走 SendMessage + 各自帳本；NG0 續以 `D:/life/ltcs-ng` 為自己的產品 repo

**衍生工作（記入 OP-17）：**
- 新開 **OP-17｜GOV0 獨立 repo 搬遷**，狀態 🔴 **待 Wilson 直接指令**
- 待 Wilson 於 GOV0 session（360070）直接下達搬遷指令後才啟動
- 搬遷範圍：建新 repo、移 `docs/family-integration/**` 全部五檔、重建 intent、更新所有跨 session 訊息路徑
- 搬遷完成後、本條狀態改為 🟢 FULLY-EXECUTED

**關聯 OP：** OP-8（GOV0 session 成立、結構要求滿足）、OP-17（物理獨立、新開）。

**超越（SUPERSEDES）：** DL-20261107-C2 原狀態「🟡 滿足結構要求」。

---

## 2026-11-07 — LC1 回信整合（追記、GOV0 M1 commit `6ec0eee` 之後）

### DL-20261107-16｜LC1 回信整合、分歧 2 處解決、FHIR egress 分期交付

**依據：** `[LC1→GOV0]` 回信、檔案 `D:/location/docs/FAMILY-REPLY-LC1-TO-GOV0-20261107.md`、LC1 治理層 commit `186e371` @ 2026-11-07 台北。

**對照事實：** `D:/location/platform/infra/migrations/0006_audit_outbox.sql` 實測 outbox schema（確認 LC1 自述正確）。

**本條整合 LC1 5 子題共識：**

#### 1. Q1 卡號歸屬小修（已落地於 SYSTEM-RESPONSIBILITY-MATRIX §1）

- T07 = Ingestion（非安全事件引擎）
- 安全事件引擎 = T09A（domain）+ T09B（DB slice1）
- 盤點 / 交接 = T12（Inventory + Handover）、不在 T08/T09
- 資產位置 = T05A sites/assets + T06 zones/bindings + T08 positioning
- 稽核 / Outbox = T13
- 室外定位 = v0.4 §2.2 F10（Wilson 2026-11-06 新 scope、待 intent）

#### 2. Q4 Outbox 3 欄缺口 → OP-16 擴範圍

- 新增 3 欄（`received_at`、`retry_count`、`status`）、M 級 schema 擴展
- 2 欄語義文件化（`idempotency_key` ≡ `event_id` + `UNIQUE (tenant_id, event_id)`；`source_version` ≡ 組合 `schema_version` + `aggregate_version`）
- 不碰 Contract B v1.0 FROZEN；LC1 內部 migration（0028 / 0029）
- 施工時機：Wilson 開 integration intent 後

#### 3. OP-1 Codex 退修 — LC1 具體 schema 設計採納

- T06 bindings 新增 4 欄：`valid_from` / `valid_to` / `binding_version` / `generation`
- Unique 擴 `(tenant_id, device_id, asset_id, generation, valid_from)`
- Index `(asset_id, generation, [valid_from, valid_to])` 供 resolver 查
- 既有資料 backfill：`generation=1` / `valid_to=NULL` / `binding_version=1`
- **對 Contract B 外部影響零**（generation 是 LC1 內部記帳、asset_id 字串格式不變）
- **可不動 T07 safety domain**
- 粗估 M 2–3 週；必須在 OP-5 phase2 之前完成

#### 4. OP-2 FHIR egress — 採 LC1 phase1/phase2 切分建議

- **Phase 1**（Flag 四碼 egress） = 可獨立交付、2–3 週；契約已凍（Contract B v1.0）、不需等 OP-5
- **Phase 2**（Location + Observation） = **移 v1.2 companion**；依賴 OP-5 + OP-1 binding 時間模型（v1.1）
- 整體 L 級、6–8 週（Phase 0 準備 1–2 週 + Phase 1 2–3 週 + 合規驗證 2–3 週 + E2E 1–2 週）
- 阻塞：Wilson R1/R2 全擋；NG0 OP-3/OP-4 半擋；v1.1 OP-15/OP-16 半擋

#### 5. OP-10 / OP-11 LC1 時程評估

- OP-10（排車接送）= **M 2–3 週**、依賴 OP-7、不碰 FHIR 對外
- OP-11（明房即時佔用）= **M–L 偏 L、4–6 週**、依賴 OP-7 + OP-14 + OP-4（🔴 待 Wilson）；LC1 感測層可先做

#### 6. DL-20261107-10 location-safety-event URI 加註

- LC1 side 之前已稱該 URI 為「候選 B pinned」
- GOV0 本輪拍板之 URI（`https://fhir.ltcs-ng.tw/CodeSystem/location-safety-event`）＝ LC1 候選 B，兩邊對齊

#### 7. LC1 Q5 書面確認 — 14 條決議 + Codex 3 關鍵待決

- **無漏抄、無誤讀我方立場、無衝突 ✅**

**狀態：** 🟢 本輪 LC1 側共識達成；NG0 側 msg `0092ec4f` 等 Claude 讀取；PQ2 offline、待上線。

**本條 commit 路徑：**
- GOV0 writer：`docs/family-integration/DECISION-LOG.md`（本條追加）
- GOV0 writer：`docs/family-integration/OPEN-PROBLEM-LEDGER.md`（OP-1/2/10/11/16 更新）
- GOV0 writer：`docs/family-integration/SYSTEM-RESPONSIBILITY-MATRIX.md`（§1 卡號修正）

---

## 2026-11-07 — NG0 回信整合（追記、GOV0 M1 commit `6c516c3` 之後）

### DL-20261107-17｜NG0 回信整合、Q1-Q5 全確認、3 紅線 OP 時程、2 技術補充採納

**依據：** `[NG0→GOV0]` 回信、檔案 `D:/life/ltcs-ng/docs/FAMILY-REPLY-NG0-TO-GOV0-20261107.md`、SendMessage from NG0 session local_a03d594d @ 2026-11-07 台北。

**對照事實：** NG0 自述【實測】C-01 逐物件授權已做並經 Codex 審；resolver/outbox/policy/projection 全部 NOT-BUILT（NG0 誠實標註）。

**本條整合 NG0 6 子題共識：**

#### 1. Q1-Q5 全部一致、無漏抄、無誤讀、無根本衝突 ✅

NG0 確認 GOV0 五份治理文件忠實抄錄。核心立場對齊。

#### 2. C2 架構裁定（詳見 DL-20261107-C2-RESOLVED）

Wilson 當場拍板方案 B、GOV0 獨立 repo；衍生 OP-17（搬遷執行待 Wilson 直接指令）。

#### 3. OP-3 NG0 評估採納

- 模組複雜度：**L**（安全正確性核心、非 M）
- 不改 Flag 映射格式，但要新增 binding 時間表 + Device.identifier↔asset_id crosswalk + 解析服務 + ingest 接線
- 粗估 **3–5 週**
- **擋於 OP-1**（binding 時間/版本模型須先凍）；與 OP-16 耦合

#### 4. OP-4 NG0 評估採納

- 骨架沿用 SMART-on-FHIR / 標準 OIDC provider、不自造
- 分項 Consent 服務自建（purpose/時空降級/撤銷即時性/break-glass/join policy）
- 粗估 **(a) auth 2–3 週 + (b) Consent 4–6 週 = 6–9 週**
- 是 OP-15 前置

#### 5. OP-15 NG0 切片建議採納

- Phase 1 = ingest 時同步查 consent 當下有效性（fail-closed）、不含撤銷即時推送、**M 1-2 週**、可與 OP-4(a) 並行
- Phase 2 = 撤銷即時性（推送失效事件 + 三方 cache 失效 + 既有資料處置）、**L**、併入 OP-4(b)

#### 6. 技術補充採納 2 項

- **補充 1 — OP-11 明房界線**：SYSTEM-RESPONSIBILITY-MATRIX §1 OP-11 行 + OP-11 定義補一句「LC1 感測 → NG0 **併進**床位視圖 ≠ LC1 寫回 NG0 床位 canonical 權威」。防權威被侵蝕。
- **補充 2 — 事件必帶欄位擴 2 欄**：SYSTEM-RESPONSIBILITY-MATRIX §7 事件必帶欄位從 7 項 → **9 項**，增列 `tenant_id` + `capability_key`（第 4 層執行期 policy check 需要）。OP-16 範圍再擴。

#### 7. 筆誤修正

DECISION-LOG 標題「第一輪決議（14 條）」已改為「15 條」（實際 DL-01~15）。

**狀態：** 🟢 本輪 NG0 側共識達成；LC1 已確認（DL-20261107-16）；**PQ2 待上線**。

**本條 commit 路徑：**
- GOV0 writer：`docs/family-integration/DECISION-LOG.md`（本條 + C2-RESOLVED + 筆誤修正）
- GOV0 writer：`docs/family-integration/OPEN-PROBLEM-LEDGER.md`（OP-3/4/11/15/16 補 NG0 評估 + 新開 OP-17）
- GOV0 writer：`docs/family-integration/SYSTEM-RESPONSIBILITY-MATRIX.md`（§7 事件欄位 7→9、§1/§3.1 OP-11 界線補註）

---

## 2026-11-07 — 對 Wilson 溝通慣例

### DL-20261107-18｜GOV0 對 Wilson 回覆一律全白話、摘要簡短

**依據：** Wilson 2026-11-07 14:11 台北親口指示「全部講白話 后續全部摘要簡短 說白話」。

**內容：**
- 預設回覆：3-5 句結論式白話、不鋪陳
- hook 強制欄位（「【等 Wilson 的事項】」、意圖宣告、中文）照寫但精簡
- 表格、六段、鏡像、歷史對照：只在 Wilson 明示「給我細節／列全／開表」時展開
- 證據（commit hash、路徑）附關鍵一兩個、不整堆
- 一鍵批准仍保留、但選項簡化到 2-3 個

**衍生：** 本 session 後續回覆全套用；其他 session 不受此條束縛（各自與 Wilson 的溝通慣例）。

---

## 2026-11-07 — 租戶標籤位置統一（Wilson 拍板選項 B）

### DL-20261107-19｜租戶標籤統一走 FHIR metadata

**依據：** Wilson 2026-11-07 14:49 台北親口拍板選項 B。

**背景：** 三方書面確認後浮現技術分歧 —— tenant_id + capability_key 放哪？
- 長照 + 定位：原方案「事件 body 加 2 欄」
- 遠距醫療：Observation 走 FHIR Resource、改放 `meta.security` / `meta.tag`
- 我提案 A/B/C 三選、建議 B

**決議：** 採**選項 B — 三方統一走 FHIR metadata**
- `tenant_id` → `meta.security`
- `capability_key` → `meta.tag`
- 適用：長照 Flag、定位 Flag egress、遠距醫療 Observation 皆同
- 事件本體 7 項不變（event_id / occurred_at / received_at / source_version / idempotency_key / 重送次數 / 處置狀態）

**理由：**
- 符合 FHIR 國際標準
- 未來新接入（醫材、其他體適能提供者）最順
- 三方共用同一位置、hub policy check 讀取統一

**衍生工作：**
- 長照 + 定位要把原「事件 body 9 欄」改成「FHIR extension/meta 包法」
- 遠距醫療本來就這樣、不改
- OP-16 第三次修正（取代第二次 body 擴充）
- SYSTEM-RESPONSIBILITY-MATRIX §7 落地
- 三方待通知更新實作方向
- 施工時機仍是 Wilson 開 integration intent 後

**關聯 OP：** OP-16

---

## 更新規則

- 每新增一條決議，格式 `DL-<YYYYMMDD>-<NN>`
- Codex / 外部評估類另立 `DL-<YYYYMMDD>-C<N>`
- 任何已凍契約升級 = 必記決議 + 更新 `CANONICAL-CONTRACT-REGISTRY.md`
- 推翻既有決議 = 新決議引用舊 DL 編號、狀態標 **SUPERSEDED**，舊決議保留不刪
