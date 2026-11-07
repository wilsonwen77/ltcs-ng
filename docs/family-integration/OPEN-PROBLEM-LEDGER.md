# 開放問題台帳（OPEN-PROBLEM-LEDGER）

- 建立日：2026-11-07（台北）
- 維護者：GOV0
- 用途：所有跨系統未結問題（OP-N）的狀態／歸屬／擋誰

---

## 狀態符號

- 🟢 **結案** — 已有共識與落地
- 🟡 **進行中** — 有方向、尚在細化
- 🔴 **待 Wilson** — 紅線／擴規格／L 級擴張
- 🟠 **草案中** — GOV0 起草、三方尚未書面回應

---

## OP 清單

| OP# | 主題 | 狀態 | 歸屬 | 擋住 | 備註 |
|---|---|---|---|---|---|
| **OP-1** | asset_id 命名空間 | 🟡 進行中（LC1 評估完畢） | LC1 發射端 + NG0 接收端 | Contract B v1.1 companion | 採解法 A（LC1 T06 bindings `subject_kind` 過濾 + NG0 fail-closed）；**Codex 退修**：binding `valid_from/valid_to` + version、asset_id 不可重用（重用產生新 generation）、resolver 以「事件發生時間」解析、無法確定歷史 binding → quarantine。**LC1 評估（2026-11-07）：M 2–3 週；T06 bindings 新增 4 欄（`valid_from`/`valid_to`/`binding_version`/`generation`）+ unique 擴 `(tenant_id, device_id, asset_id, generation, valid_from)` + index `(asset_id, generation, [valid_from, valid_to])`；既有資料 backfill `generation=1`、`valid_to=NULL`；對 Contract B 外部影響零；可不動 T07 safety domain；需於 OP-5 phase2 之前完成** |
| **OP-2** | LC1 FHIR egress gateway 時程 | 🔴 待 Wilson（LC1 評估完畢） | LC1 | sos 碼 / phase2 Location | L 級、整體 6–8 週。**LC1 2026-11-07 建議分期**：Phase 0 準備 1–2 週；**Phase 1 四碼 egress（location-safety-event）可獨立 2–3 週交付**；合規驗證 2–3 週（需 OP-3/OP-4 到位）；E2E 1–2 週。阻塞：Wilson R1/R2 全擋；NG0 OP-3/OP-4 半擋；v1.1 OP-15/OP-16 半擋。**Phase 2（Location + Observation）移 v1.2 companion**（依 DL-20261107-16） |
| **OP-3** | NG0 asset_id ↔ subject resolver 實作 | 🔴 待 Wilson | NG0 | Contract B 執行期正確性 | L 級、待 Wilson |
| **OP-4** | NG0 SMART / OIDC + 分項 Consent | 🔴 待 Wilson | NG0 | Flag ingest consent 檢查 | L 級、待 Wilson |
| **OP-5** | Contract B phase2 Location / Observation 映射 | 🟠 草案中 | GOV0 起草、三方回應 | v1.1 companion | 位置資料入 FHIR Location + 連續性 Observation |
| **OP-6** | PQ2 對 Contract B 無異議 | 🟢 結案 | PQ2 | — | PQ2 frozen `5bb606e`、結案 2026-11-07 |
| **OP-7** | Capability manifest spec | 🟠 草案中 | GOV0 起草 | v1.1 companion | 方案 C + 紅線五層（細節見 `CANONICAL-CONTRACT-REGISTRY.md §4.1`） |
| **OP-8** | 上層治理層（GOV0） | 🟡 進行中 | GOV0 | — | 本 session 本輪 M1 初始化中 |
| **OP-9** | Device 三面拆分細化（多重投影） | 🟠 草案中 | GOV0 起草 | v1.1 companion | 身分 NG0 / 位置 LC1 / 硬體 PQ2（詳見 `SYSTEM-RESPONSIBILITY-MATRIX.md §2`） |
| **OP-10** | 排車接送能力 scope | 🟠 草案中（LC1 評估完畢） | GOV0 + LC1 + NG0 | capability manifest v1.1 | `ltcs.cap.staff-transport` + 狀態機 request/accept/assign/arrive/cancel/no-show。**LC1 評估（2026-11-07）：M 2–3 週；需 LC1 側 `dispatch_events` 擴欄（既有 0024 migration 底、再擴 M 級）；不碰 FHIR 對外；依賴 OP-7 manifest spec 先定** |
| **OP-11** | 明房 bed-occupancy-realtime 能力 scope | 🟠 草案中（LC1 評估完畢） | GOV0 + LC1 + NG0 | capability manifest v1.1 | `ltcs.cap.bed-occupancy-realtime` + FP/FN/感測離線/人工覆核規則。**LC1 評估（2026-11-07）：M–L 偏 L、4–6 週（含時空精度降級 + consent 門）；依賴 OP-7 manifest spec + OP-14 紅線五層層 4 policy check + OP-4 NG0 Consent service（🔴 待 Wilson）；LC1 感測層可先做，對外送 NG0 床位視圖需 OP-4 到位** |
| **OP-12** | VR R&D spike 時程 | 🟡 進行中 | LC1 自研 | 體驗層時程 | 體驗層隔離、不污染核心契約 |
| **OP-13** | 醫材硬體數據模組歸 PQ2 | 🔴 待 Wilson | PQ2 | PQ2 擴規格 | 跨非目標 L 級擴張、需 Wilson 擴規格 + 法規分類 + 新 intent |
| **OP-14** | 紅線五層 server-side（含稽核 + 可重放） | 🟠 草案中 | GOV0 + NG0 | capability manifest v1.1 | 詳見 `CANONICAL-CONTRACT-REGISTRY.md §4.1` |
| **OP-15** | Flag ingest consent 時效 / 撤銷即時性 | 🔴 待 Wilson | NG0 Consent service | v1.1 companion | 需 OP-4 先定 |
| **OP-16** | Flag ingest 去重 / 遲到 / 重放 / 亂序容忍 + LC1 Outbox schema 擴展 | 🟠 草案中（**範圍擴充 2026-11-07**） | NG0 + LC1 | v1.1 companion | 事件屬性（詳見 `SYSTEM-RESPONSIBILITY-MATRIX.md §7`）。**本 OP 2026-11-07 擴範圍（依 DL-20261107-16）**：LC1 側 `outbox` schema 擴 M 級——新增 3 欄（`received_at`、`retry_count`、`status` 至少三態 pending/published/failed/quarantined）+ 2 欄語義文件化（`idempotency_key` ≡ 現行 `event_id` + `UNIQUE (tenant_id, event_id)`；`source_version` ≡ 組合 `schema_version` + `aggregate_version`）。LC1 現況確認：`platform/infra/migrations/0006_audit_outbox.sql` 已有 `event_id`/`occurred_at`/`schema_version`/`aggregate_version`/`published_at`，確認 3 欄缺口 |

---

## 聚合視角

### 紅線 OP（🔴 待 Wilson）

- **OP-2**（LC1 FHIR egress gateway 時程）
- **OP-3**（NG0 asset_id resolver）
- **OP-4**（NG0 SMART/OIDC + 分項 Consent）
- **OP-13**（醫材硬體歸 PQ2）
- **OP-15**（Flag ingest consent 時效）

**→ 這五項不解、Contract B v1.1 companion 不能凍。**

### Codex 整合評估三大關鍵待決（§5）

| # | 內容 | 連結 OP | 狀態 |
|---|---|---|---|
| ① | resolver / Consent / SMART-OIDC / join policy 誰持有 | OP-3 + OP-4 + OP-15 | 🔴 NG0 實作、GOV0 定政策、待 Wilson |
| ② | 治理 owner 獨立於 NG0 runtime writer、但不新增平行施工 session；NG0 暫代受約束 registry、不能單方改 Contract A/B | OP-8 | 🟡 本 session（GOV0）成立 = 滿足 |
| ③ | Contract B v1.1 先凍 binding version / 事件去重 / 時間有效性 / 撤銷 / DeviceMetric-Observation 對應 / phase2 Location 再開施工 | OP-1 + OP-5 + OP-9 + OP-15 + OP-16 | 🟠 companion 草案中 |

### 擋著 v1.1 companion 的 OP

OP-1、OP-5、OP-7、OP-9、OP-10、OP-11、OP-14、OP-15、OP-16

**→ 共 9 項，分 5 類：**

1. **資料模型**：OP-1（asset_id binding 時間/版本）、OP-5（phase2 Location）、OP-9（Device 三面）
2. **能力治理**：OP-7（manifest 方案 C）、OP-14（紅線五層）
3. **能力定義**：OP-10（排車）、OP-11（明房）
4. **時效與撤銷**：OP-15、OP-16

---

## 更新規則

- 任何 OP 狀態變化、GOV0 在本檔 append 日期戳與新狀態
- OP 結案（🟢）必須同步至 `DECISION-LOG.md`
- 新開 OP：取 `OP-<N>`、N 單調遞增、不重用
