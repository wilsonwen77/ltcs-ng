# Canonical 契約帳本（CANONICAL-CONTRACT-REGISTRY）

- 建立日：2026-11-07（台北）
- 維護者：GOV0
- 用途：記錄三方家族所有已凍結／進行中契約的版本、雜湊、frozen commit、CodeSystem URI

---

## 1. Contract A — PQ2 ↔ NG0 體適能 FHIR 映射

| 欄位 | 值 |
|---|---|
| **版本** | v1.0 FROZEN |
| **使命** | 6 項體適能指標 → FHIR Observation |
| **category** | `activity` \| `exam`（**非 `vital-signs`**） |
| **禁** | 不寫 Condition、只送去識別數值、影像不出機 |
| **Canonical sha256** | `403c4046`（檔雜湊前綴） |
| **PQ2 frozen commit** | `0102745` |
| **PQ2 FHIR adapter commit** | `1cdf3cd` |
| **NG0 存檔路徑** | `D:/life/ltcs-ng/docs/design/CONTRACT-A-PLEQ-ltcs-ng-FHIR-mapping-v1.0.md` |
| **PQ2 映射文件位置** | `D:/pleq/docs/design/10/`（請向 PQ2 session 索取精確檔名） |

### 1.1 6 項指標（概要）

契約文件為準；GOV0 僅記錄索引：請直接讀 `docs/design/CONTRACT-A-PLEQ-ltcs-ng-FHIR-mapping-v1.0.md`。

### 1.2 v1.1 候選項（尚未凍結）

- OP-13 醫材硬體數據模組（DeviceMetric + Observation 分離、11073 PHD 標準對應）—— 🔴 L 級擴張、待 Wilson 擴規格

---

## 2. Contract B — 三方定位聯邦

| 欄位 | 值 |
|---|---|
| **版本** | v1.0 FROZEN（LC1 commit msg 標 v0.1、Wilson 三 session GO 升 v1.0） |
| **使命** | 長照 hub；定位送 opaque asset_id + 選填 external_ref；asset_id↔subject 解析只在 hub |
| **Subject 範圍** | Patient 或 Practitioner |
| **路由** | hub-mediated、**禁 N×N 點對點** |
| **Phase 1** | FHIR `Flag`（fall / bed-exit / zone-exit / wander-out、category=safety） |
| **Phase 2** | FHIR `Location` + `Observation`（v1.1） |
| **去識別** | 是；consent fail-closed；租戶 server-stamp + RLS |
| **禁** | 不寫 Condition |
| **Canonical sha256** | `b19e6dd6`（檔雜湊前綴） |
| **NG0 存檔路徑** | `D:/life/ltcs-ng/docs/design/CONTRACT-B-location-federation-v1.0.md` |

### 2.1 三方 frozen commit 帳本（互記一致）

| 代號 | repo | frozen commit |
|---|---|---|
| **LC1** | `D:/location` | `7ef47ca` |
| **NG0** | `D:/life/ltcs-ng` | `41bf176` |
| **PQ2** | `D:/pleq` | `5bb606e` |

**版本標號統一寫法：** `Contract B v1.0 FROZEN（LC1 commit msg 標 v0.1、Wilson 三 session GO 升 v1.0）`

### 2.2 v1.1 候選項（companion 待框）

- OP-5：Phase 2 Location + Observation 映射
- OP-7：capability manifest spec（方案 C + 紅線五層）
- OP-9：Device 三面拆分（多重投影資料模型）
- OP-14：紅線五層 server-side（含稽核 + 可重放）
- OP-15：Flag ingest consent 時效 / 撤銷即時性（由 NG0 Consent service 定）
- OP-16：Flag ingest 去重 / 遲到 / 重放 / 亂序容忍

v1.1 **凍結前**不得開施工。companion sha256 進本帳本。

---

## 3. CodeSystem URI Registry

### 3.1 已確認（NG0 2026-11-07 拍板）

| CodeSystem | URI | 碼表 |
|---|---|---|
| **location-safety-event**（Contract B phase1） | `https://fhir.ltcs-ng.tw/CodeSystem/location-safety-event` | `fall`、`bed-exit`、`zone-exit`、`wander-out` |

### 3.2 v1.1 候選（待凍）

- `sos`（Contract B phase1 擴充）→ 待 OP-2（LC1 FHIR egress gateway 時程）

### 3.3 命名規則

- URI 命名空間：`https://fhir.ltcs-ng.tw/CodeSystem/<domain>-<event-class>`
- 版本化：若碼表語意變更，URI 加版本尾或新開 CodeSystem，不原地覆寫

---

## 4. 相依契約（非 FHIR 正式契約、但納管）

### 4.1 Capability Manifest（LC1 → NG0、方案 C + 紅線五層）

- **方案**：LC1 單寫版本化 manifest；NG0 hub 側 `(tenant_id, capability_key, enabled)` 訂閱表 + ingest fail-closed
- **紅線五層**：
  1. LC1 CI schema CHECK
  2. NG0 讀 manifest 過濾
  3. Subscription 只接已啟用
  4. 執行期 policy check（每事件依 tenant/capability/purpose/subject type）
  5. 路由後驗證（寫 FHIR 前查 destination/resource/scope/forbidden）
  - ＋稽核與可重放證據
- **交付路徑**：Contract B v1.1 companion
- **凍結條件**：三方同意 + Wilson GO、manifest sha256 進本帳本

---

## 5. 版本升級流程（任何契約升到 v1.1 都走這套）

1. GOV0 在 OPEN-PROBLEM-LEDGER 聚合待決項
2. GOV0 起草 v1.1 draft（文件放 `docs/family-integration/drafts/`）
3. 三方 session 書面回覆（SendMessage）
4. 若無技術阻塞：Wilson 拍板 → 三方同時凍 commit → 收齊 frozen commit 帳本
5. GOV0 更新本檔、`DECISION-LOG.md` 記錄
6. 任何不同步（三方 sha256 對不上）= **fail-closed**，不得宣稱 v1.1 生效

---

## 6. 查對命令（Wilson 可自檢）

```bash
# Contract A 帳本核對
sha256sum "D:/life/ltcs-ng/docs/design/CONTRACT-A-PLEQ-ltcs-ng-FHIR-mapping-v1.0.md"

# Contract B 帳本核對
sha256sum "D:/life/ltcs-ng/docs/design/CONTRACT-B-location-federation-v1.0.md"

# 三方 frozen commit 查看
git -C "D:/life/ltcs-ng" log --oneline 41bf176 -1
git -C "D:/location"      log --oneline 7ef47ca -1
git -C "D:/pleq"          log --oneline 5bb606e -1
```

（LC1 與 PQ2 的 git 查詢需由 Wilson 自行在那兩個 repo 執行；GOV0 **唯讀跨 repo**，不代跑。）
