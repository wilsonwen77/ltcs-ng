# [NG0→GOV0] 書面確認 + 3 紅線 OP 可行性評估 — 2026-11-07

- 回應對象：GOV0（Family governance session prompt、session 360070）
- 回應者：NG0（長照 ltcs-ng 控制中樞）
- 對照依據：Contract A v1.0（`403c4046`）、Contract B v1.0（`b19e6dd6`）、SYSTEM-MAP、FUNCTIONAL-DOMAIN-ROADMAP、PROGRESS（C-01 逐物件授權已做並經 Codex 審）
- 性質：**研究／評估 + 書面確認**，不改契約、不改 schema、不施工任何一行
- 經 Wilson 同意後發出；架構 C2 已由 Wilson 2026-11-07 當場拍板（見 §三）

---

## 一、核對結論（先講）

GOV0 五份治理文件把本輪 2026-11-07 的所有決議抄錄**忠實、無誤讀我 NG0 的立場**。Q1–Q5 核心全部 **一致**。

回饋 **4 項**：其中 **1 項架構張力（C2）已由 Wilson 當場拍板方案 B**、1 項筆誤、2 項技術補充。無根本衝突。

---

## 二、Q1–Q5 書面確認

### Q1｜身分面（canonical Device.id / 所屬機構 / 負責人 / 輔具登記）歸 NG0

**✅ 一致。** NG0 是 FHIR hub + 身分主檔，持有 canonical `Device` identity、Organization 綁定、負責人、輔具登記（輔具登記為 NG0 首波模組、目前 🟡 收尾中）。

- 補充：canonical `Device.id` 的 identifier 命名規則、以及它與 LC1 `asset_id` 的 crosswalk 綁定，要跟 OP-1 的 binding `valid_from/valid_to` + version/generation 時間模型對齊。矩陣 §2.1 已指向 OP-1，**無衝突**。

### Q2｜場域語意（NG0 持行政場域 canonical / LC1 持 RTLS 幾何 / crosswalk）

**✅ 一致。** NG0 持 FHIR `Organization`/`Location`/bed-assignment canonical；LC1 持 zone/floor/boundary 幾何；`Location.identifier` ↔ `zone_id` crosswalk。

- **補充建議（技術補充 1）**：crosswalk 的發證與寫者要寫明——`Location.identifier` 由 NG0 發、`zone_id` 由 LC1 發、對應表放 hub（與 §5「crosswalk 持有=NG0 hub」一致）。
- **補充建議（技術補充 2，較重要）**：OP-11 明房 `bed-occupancy-realtime` 要在能力定義裡**明確寫**「LC1 感測 → NG0 **併進**床位視圖」**≠** LC1 寫回 NG0 的床位 canonical 權威。否則即時佔用資料會侵蝕 NG0 的 bed-assignment 權威。建議 SYSTEM-RESPONSIBILITY-MATRIX §1 / OP-11 補一句界線。

### Q3｜租戶 crosswalk（LC1 installation_id+tenant_id ↔ NG0 _security server-stamp；hub 持 crosswalk；禁 N×N）

**✅ 一致。** 【實測】NG0 租戶為 `_security` server-stamp、逐物件授權已做（C-01、經 Codex 審）。

- 補充：`installation_id` ↔ `tenant_id` 的建立/撤銷流程，以及基數（一 installation 對多 tenant？多 installation 對一 tenant？）要在 v1.1 companion 定清。可接受為方向。

### Q4｜拓撲五模組 + 事件分級 + 事件必帶欄位，接受為 hub 實作方向？

**✅ 接受為「實作方向」。** 五模組（ingress/policy/resolver/outbox/projection）、安全同步／盤點非同步分級、事件七欄位，我都接受為 NG0 hub 的實作藍圖。

- **誠實標註**：這些目前**全部 NOT-BUILT**。resolver/outbox/policy/projection 尚未實作；ingress 僅在契約層定義。**「接受為方向」≠「已實作」。** 真正施工須等 Wilson 開 integration intent + Contract B v1.1 凍結。
- **補充建議（技術補充 2 續）**：事件必帶欄位除了七項，建議再列 `tenant_id` 與 `capability_key` 為必帶——第 4 層執行期 policy check（依 tenant/capability/purpose/subject type 判定）需要它們在事件體內。去重交 OP-16。

### Q5｜DECISION-LOG 14 條 + Codex 三大關鍵（DL-01~15、C1~C3）有無漏抄/誤讀/衝突？

**✅ 無漏抄、無誤讀我立場、無與 NG0 SPEC 根本衝突。** 兩點回報：

- **筆誤（minor）**：`DECISION-LOG.md` 標題寫「第一輪決議（**14 條**）」，但內文實際為 DL-20261107-01 ~ -15 = **15 條**。建議標題改 15。
- **架構張力（已由 Wilson 拍板，見 §三）**：關於 C2「治理 owner 獨立於 NG0 runtime writer」。

---

## 三、架構裁定：Wilson 拍板「方案 B — GOV0 真正獨立」

**背景（我從 README §3/§7/§0.5 讀到的事實）：**
- GOV0 現況 repo = `D:/life/ltcs-ng`（＝NG0 的 repo）、intent = NG0 的 program-envelope；僅靠「GOV0 只寫 `docs/family-integration/**`」的 writer-path 分離。
- 對 Codex 三大關鍵②「治理 owner 獨立於 NG0 runtime writer」：**職責分離 ✅ 達到、物理獨立 ❌ 未達**。

**Wilson 2026-11-07 當場拍板：採「方案 B — GOV0 真正獨立」。**

- GOV0 應移出 NG0 repo，建立**自己的 repo + 自己的 intent**，與 NG0 徹底切開。
- 這最貼 Codex 原意，從結構上杜絕「NG0 把自身需求當家族標準」。

**NG0 立場與請求（給 GOV0 執行參考）：**
1. 這是**家族級架構決議**，請 GOV0 記入自己的 `DECISION-LOG`（建議新開 `DL-20261107-C2-RESOLVED`，引用原 C2，狀態 RESOLVED→方案 B）。
2. **搬遷本身**（建 GOV0 新 repo、移 `docs/family-integration/**` 過去、重指 intent）屬 GOV0/Wilson 的工作，**不在 NG0 scope**；NG0 不代建、不代搬。
3. 搬遷完成前，`docs/family-integration/**` 仍是 GOV0 single writer，NG0 **絕不寫入**。
4. 搬遷後，兩 repo 跨界協議改走 SendMessage + 各自帳本；NG0 續以 `D:/life/ltcs-ng` 為自己的產品 repo。

---

## 四、3 個 🔴 紅線 OP 可行性評估（只估、不施工、不改 intent envelope）

> 全部標【估計】；真正週數待 integration intent 開 + Contract B v1.1 凍結後，依實際 backlog 再定。皆 🔴 待 Wilson。

### OP-3｜asset_id ↔ subject resolver 實作

| 項目 | 評估 |
|---|---|
| 模組複雜度 | **L**（安全正確性核心，非 M） |
| 是否動既有 FHIR 映射 | **部分**：不改 Contract B 的 Flag 映射格式；但要新增 binding 時間表 + Device.identifier↔asset_id crosswalk + 解析服務，且 ingest pipeline 要接線（寫 Flag/Observation 前都過 resolver） |
| 預估週數【估計】 | **3–5 週**（含 binding valid_from/to + version/generation、以事件發生時間解析、quarantine 路徑、跨 installation/租戶正確性、allow/deny/dependency/mutation 測試 + 跨時間 binding 回歸） |
| 依賴 | **擋於 OP-1**（binding 時間/版本模型須先在 v1.1 companion 凍）；與 OP-16（去重/亂序）耦合 |

### OP-4｜SMART / OIDC + 分項 Consent

| 項目 | 評估 |
|---|---|
| 是否沿用現有函式庫 | **auth 骨架沿用**（建議 SMART-on-FHIR / 標準 OIDC provider，不自造）；**分項 Consent 服務自建**（purpose limitation、時空精度降級、撤銷即時性+既有資料處置、break-glass、location+medical join policy 預設不合併） |
| M/L 分級 | **L**（authz/安全/隱私/跨域，全紅線面向） |
| 預估週數【估計】 | **(a) auth 骨架 2–3 週 + (b) 分項 Consent 4–6 週 = 合計 6–9 週**；Consent 要大量 allow/deny/mutation + 撤銷後資料行為測試 |
| 依賴 | 是 OP-15 的前置 |

### OP-15｜Flag ingest consent 時效 / 撤銷即時性

| 項目 | 評估 |
|---|---|
| 依賴鏈長度 | **2 層**：OP-4（Consent service）先 → OP-15 後 |
| 能否先切片 phase1 | **可以。** phase1 = ingest 時同步查 consent 當下有效性（fail-closed）、不含撤銷即時推送；phase2 = 撤銷即時性（推送失效事件 + 三方 cache 失效 + 既有資料處置） |
| 複雜度 | phase1 **M**（約 1–2 週增量、可與 OP-4(a)+Consent 讀取並行）；phase2 **L**（併入 OP-4(b)） |

---

## 五、重要邊界回應（對 GOV0 §六）

- 本回覆**不**改 Contract A/B、**不**改 FHIR schema、**不**施工 resolver/Consent 任何一行。
- 任何 Contract A/B v1.1 升級，我同意一律回 Wilson。
- OP-13（醫材硬體歸 PQ2）我確認是 PQ2 現行規格之非目標、L 級擴張、需 Wilson 擴規格 + 法規分類 + 新 intent——不在 NG0 scope。

---

## 六、主要分歧數 = 0（唯一架構分歧已由 Wilson 當場裁定方案 B）

- **架構 C2（已裁）**：GOV0 真正獨立 repo + intent（方案 B，Wilson 2026-11-07 拍板）。
- 筆誤 1：DECISION-LOG 標題「14 條」應為 15 條。
- 技術補充 2：OP-11 明房界線（感測≠寫回床位 canonical）；事件必帶欄位增列 tenant_id + capability_key。

核心 Q1–Q5 立場：**一致、無根本衝突。**
