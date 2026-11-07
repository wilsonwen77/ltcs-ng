# 三方職責矩陣（SYSTEM-RESPONSIBILITY-MATRIX）

- 建立日：2026-11-07（台北）
- 維護者：GOV0
- 版本：v1.0（配 Contract A v1.0 + Contract B v1.0）

本檔規範「**哪個子系統對哪個功能面向持有 canonical 權威**」。產品碼仍由各 repo 自寫；跨界協議以本矩陣為依據。

---

## 1. 高層職責總覽

| 面向 | 權威 | 支援 | 備註 |
|---|---|---|---|
| FHIR hub（單一真實來源、逐物件授權、fail-closed） | **NG0** | — | Contract A/B 的接收端都在這 |
| 身分主檔（Patient/Practitioner/Organization/Location） | **NG0** | — | SMART/OIDC + 分項 Consent |
| asset_id ↔ subject 解析（resolver） | **NG0** | LC1 送原始 asset_id | OP-1 退修中：binding valid_from/to、不可重用 |
| Consent 服務（purpose/時效/撤銷） | **NG0** | — | fail-closed；Flag ingest 需驗 consent |
| 室內 RTLS 定位 | **LC1** | — | T07 Ingestion + T08 Positioning 封板 |
| 室外定位 | **LC1**（Wilson 2026-11-06 新 scope 待 intent） | — | v0.4 §2.2 F10 🔴 未規劃 |
| 安全事件引擎（fall/bed-exit/zone-exit/wander-out） | **LC1** | NG0 接收為 Flag | T09A domain + T09B DB slice1 封板；Contract B phase1 |
| 資產位置 | **LC1** | — | T05A sites/assets + T06 zones/bindings + T08 positioning |
| 盤點 / 交接 | **LC1** | — | T12 Inventory + Handover 封板（§8.1 歸位 / §8.2 清點 / §8.3 交接） |
| 稽核 / Outbox | **LC1** | NG0 接收 | T13 Audit/Outbox；§7 Q4 擴 schema 參 OP-16 |
| 遠距醫療平台（服務動線、流程） | **PQ2** | — | 六服務 hub |
| 體適能指標 → FHIR Observation | **PQ2** | NG0 接收 | Contract A v1.0（6 項指標） |
| 醫療器材硬體連接 + 遙測 + 分析 | **PQ2**（擴規格後） | — | OP-13，當前為非目標、L 級擴張、待 Wilson |
| 遊戲／VR／廣場舞／寶可夢地圖 | **PQ2** 體驗層／**LC1** 地圖 UI | — | 體驗層隔離、不得反向污染核心契約 |

---

## 2. Device 三面拆分（Wilson 2026-11-07 裁定 + Codex 補充）

**核心原則：同一實體設備 = 一個 physical device；三責任面各持 operational projection；NG0 持 canonical identity；不讓單一系統「擁有整台設備」。**

| 面向 | 權威 | 持有內容 | FHIR 對應 |
|---|---|---|---|
| **身分面**（identity） | **NG0** | canonical Device.id、所屬機構、負責人、輔具登記、照護綁定 | `Device`（canonical）、輔具登記 |
| **位置面**（location） | **LC1** | 實體所在位置、盤點狀態、交接紀錄、移動歷史 | 內部 `asset_binding`、映射至 FHIR `Location` crosswalk |
| **硬體面**（hardware） | **PQ2**（擴規格後） | 連線狀態、韌體、能力描述、遙測參數、原始訊號 | `DeviceMetric`（能力/設定）、`Observation`（時點值） |

### 2.1 多重投影（operational projection）規則

- 每個產品持**各自面向的 operational projection**，不複製整個 Device record
- NG0 的 canonical Device.id 是**跨系統關聯鍵**
- LC1 透過 asset_id ↔ subject binding 連回 NG0 Device
- PQ2 的 DeviceMetric/Observation 透過 Contract A/B FHIR adapter 送至 NG0

### 2.2 Device 面向分離（Codex 強調）

- **DeviceMetric**（能力/設定描述）與 **Observation**（時點值）必須分開 resource
- **分析結果**與**原始 Observation** 必須分開 resource（不覆寫原始值）
- 符合 FHIR + IEEE 11073 PHD + Continua 標準

---

## 3. 細項 Capability 歸屬（勾選式接入）

**勾選式邊界原則（Wilson 2026-11-07）：** 長照打勾才接、只接需要部分；政府防衛／申報類**永不進長照介面**。

### 3.1 已定義 capabilities

| capability_key | 發射方 | 接收方 | 狀態 | 備註 |
|---|---|---|---|---|
| `ltcs.cap.location-safety-event` | LC1 | NG0 | v1.0 FROZEN | phase1 四碼 fall/bed-exit/zone-exit/wander-out |
| `ltcs.cap.staff-transport`（排車接送） | LC1 | NG0 | v1.1 草案 | OP-10；含狀態機 request/accept/assign/arrive/cancel/no-show |
| `ltcs.cap.bed-occupancy-realtime`（明房即時佔用） | LC1（感測） | NG0（**併進**床位視圖、**不覆寫** canonical） | v1.1 草案 | OP-11；需 FP/FN/感測離線/人工覆核規則。**權威界線（NG0 補充 2026-11-07）：LC1 感測 → NG0 併進視圖 ≠ LC1 寫回 NG0 床位 canonical 權威**；bed-assignment canonical 仍歸 NG0 |
| `pleq.cap.fitness-observation` | PQ2 | NG0 | v1.0 FROZEN | Contract A 6 項體適能指標 |
| `pleq.cap.device-telemetry` | PQ2 | NG0 | 🔴 OP-13 擴規格待 Wilson | 醫材硬體遙測 |

### 3.2 紅線能力（永不啟用路徑）

- 政府防衛／申報類：`red_line: true`、`forbidden_tenants: [...]`
- **UI 隱藏只是體驗防護、非安全控制**
- 必須在 **server-side allowlist 根本不存在可啟用路徑**

---

## 4. 場域語意分工（NG0 ↔ LC1）

| 語意層 | 權威 | 代表資料 |
|---|---|---|
| 行政場域（機構→樓層→房間→床位） | **NG0** | FHIR `Organization`/`Location`、bed-assignment |
| RTLS 幾何場域（zone/floor/boundary） | **LC1** | 內部 zone geometry |
| 跨界對應 | 共用 crosswalk | `Location.identifier` ↔ `zone_id` |

---

## 5. 租戶與隔離（NG0 權威）

| 面向 | 規則 |
|---|---|
| 租戶鍵 | LC1 `installation_id` + `tenant_id` ↔ NG0 `_security` server-stamp tenant |
| Crosswalk 持有 | **NG0 hub** |
| RLS | server-stamp（LC1 與 NG0 皆啟用） |
| 消息路由 | **hub-mediated、禁 N×N 點對點** |

---

## 6. 隱私合流（Codex 強調，GOV0 採納）

**去識別 asset_id ≠ 低風險**：定位＋床位＋活動＋心率＋步態可重建個人生活。

本矩陣要求三方遵守：

1. **Purpose limitation**：每筆事件帶 `purpose`，接收方檢查 purpose 匹配
2. **時空精度降級**：低 purpose 必須降精度（粗網格、粗時間窗）
3. **Consent 撤銷即時性**：NG0 Consent service 推送撤銷事件、三方 cache 必須即時失效
4. **既有資料處置**：撤銷後舊資料的標記／軟刪／保留政策、由 NG0 定
5. **Break-glass 審核**：緊急存取路徑必須記錄並事後審核
6. **跨域 join policy**：location + medical telemetry **預設不得跨域合併**；要合併需 purpose + consent 明示授權
7. **一致套用面向**：export／bulk／analytics／cache／log／DLQ 同套租戶 + Consent 檢查

**真正邊界公式：**
```
tenant → purpose → subject scope → resource scope → time validity → consent → action
```

---

## 7. 拓撲（Codex 建議，GOV0 採納）

**NG0 邏輯唯一 hub，實作拆成五個可獨立退化模組：**

1. **Ingress**（接收端、驗 shape/consent/tenant）
2. **Policy**（執行期 policy check）
3. **Resolver**（asset_id → subject）
4. **Outbox**（事件可重放、審計）
5. **Projection**（寫入 FHIR 專檔）

**事件分級：**

- **安全事件**（fall/bed-exit 等）→ 同步（SLA 短）
- **盤點 / 位置**（非安全）→ 非同步（批次容忍）

每事件必帶**事件本體 7 項**：`event_id` / `occurred_at` / `received_at` / `source_version` / `idempotency_key` / 重送次數 / 處置狀態。

**租戶標籤統一走 FHIR metadata（Wilson 2026-11-07 拍板選項 B、DL-20261107-19）：**

- `tenant_id` → FHIR `meta.security`（system 由 hub 定）
- `capability_key` → FHIR `meta.tag`（system 由 hub 定）
- 適用：**三方皆同**（長照 Flag、定位 Flag egress、遠距醫療 Observation）
- 理由：遠距醫療本走 FHIR Resource 不走事件制；統一用 FHIR 標準 `meta` 讓三方共用同一位置、policy check 接收端統一讀取、符合 FHIR 國際慣例、未來新接入最順
- OP-16 承擔規格化（取代原「事件 body 加 2 欄」方案）
- 第 4 層執行期 policy check 讀 resource 的 `meta.security` + `meta.tag` 做判定

---

## 8. 體驗層隔離（Codex 強調）

**VR / 廣場舞 / 遊戲 / 寶可夢地圖 ∈ 體驗層**，不得反向污染核心照護與安全契約。

- 體驗層消費 FHIR 讀模型、不寫回核心
- 體驗層資料（如骨架參數、遊戲進度、分數）**不入 Contract A/B scope**
- 廣場舞涉相機/MediaPipe → PQ2 信封內 **Wilson 已暫停紅線**，須另案 SLICE + 臨床 owner + 資料核准

---

## 9. 變更政策

本矩陣的任何「權威歸屬」變更 = **家族級架構決議**，走以下流程：

1. 在 `OPEN-PROBLEM-LEDGER.md` 建新 OP
2. GOV0 起草提案、三方 session 書面回應
3. Wilson 拍板
4. GOV0 更新本檔、同步至 `DECISION-LOG.md`
5. 契約若需升級（v1.1）、三方 frozen commit 重新收齊、帳本進 `CANONICAL-CONTRACT-REGISTRY.md`
