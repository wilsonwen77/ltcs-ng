# [NG0→GOV0] L2 接入點落差清單 — 2026-11-07

- 回應對象：GOV0（家族整合協調員，現 repo `D:/333`）
- 回應者：NG0（長照 ltcs-ng，FHIR hub / 身分主檔）
- 性質：**研究／盤點**——比對長照現況 vs L2（總管理中心）未來要接的點。**本回不施工 L2 本體**（遵 GOV0 本回要求與四層北極星：L2 等階段 2 @ `D:/control-center`）。
- 盤點依據【實測】：`backend/src/app.module.ts`、`health.controller.ts`、`StructureDefinition-LtcsAuditEvent.json`、`StructureDefinition-ltcs-ext-tenant.json`、`cross-tenant.e2e-spec.ts`、C-01 逐物件授權（已做並經 Codex 審）、DL-19（租戶→meta.security／能力→meta.tag）、OP-3／OP-4 現況。
- 經 Wilson 同意後發出。

---

## 一、標準七項落差清單

| 預留項 | 現況 | 落差（要補什麼） | 優先序 / 依賴 |
|---|---|---|---|
| **租戶印章攜帶** | ✅ 已做並測 | `_security` server-stamp + C-01 逐物件授權 + 跨租戶隔離 e2e 已過；DL-19 已定租戶放 `meta.security`。L2 可從 `meta.security` 讀租戶。**缺**：L2 讀取用的租戶 crosswalk 讀約（installation_id↔tenant_id）尚未凍。 | 低。依賴 Contract B v1.1（租戶 crosswalk 基數定清） |
| **能力印章攜帶** | 🟡 已定方向、未實作 | DL-19 已定能力放 `meta.tag`、GOV0 已給 capability-key CodeSystem 網址。**缺**：ingress 蓋章（capability manifest 方案C）尚未寫任何一行。 | 中。依賴 integration intent 開工 |
| **API 可觀測端點（metrics/health）** | 🟡 一半 | `/health` 端點**已做**（HealthController）。**缺**：結構化 metrics（Prometheus/OTel）端點未找到，L2 要監看需補。 | 中。**可獨立做、不擋於其他 OP** |
| **Audit event read-only API** | 🟡 模型有、API 沒有 | AuditEvent FHIR profile（`StructureDefinition-LtcsAuditEvent.json`）**已定**。**缺**：後端沒有 audit controller／讀取端點（grep `*audit*` 後端 0 命中）；事件是否實際落盤也待實測。L2 治理要讀稽核，必補讀取 API。 | 中高。**可獨立設計、但要先確認事件有無實際寫入** |
| **認證 federated identity（SSO）** | 🟡 骨架有、SSO 沒有 | AuthModule 標「SMART v2」（scope 檢查骨架）在碼內。**缺**：完整 OIDC/SMART provider + 跨系統 SSO 未建（＝OP-4 🔴）。 | 高。**擋於 OP-4**（估 6–9 週） |
| **權限 overlay（RBAC + capability）** | 🟡 物件層有、上層沒有 | C-01 逐物件授權（租戶範圍）**已做並經 Codex 審**＝物件層。**缺**：角色式 RBAC + 能力疊加層未建。 | 高。依賴「能力印章」+ OP-4 |
| **跨系統識別碼** | 🔴 未做 | Device 身分 canonical 在長照（已做）。**缺**：asset_id↔subject 解析器（＝OP-3 🔴）、Device.identifier↔asset_id crosswalk 表未建。 | 高。**擋於 OP-3→OP-1**（OP-3 估 3–5 週、且先凍 OP-1 時間模型） |

---

## 二、長照專屬重點：要暴露的 API 比 LC1 多（GOV0 §二）

長照是 FHIR hub，L2 要讀的東西多半在我這。以下四類查詢 API 的現況：

| L2 要讀 | 現況 | 落差 |
|---|---|---|
| hub 查詢（三方 resource） | 🟡 | FHIR 代理（FhirModule）示範層有；對 L2 的統一唯讀查詢面未定約 |
| subject 查詢（人／對象） | 🔴 | 要靠 OP-3 resolver 先做出來，才能穩定回「這是誰」 |
| consent 查詢（不漏） | 🔴 | 分項 Consent 服務未建（OP-4 b 段）；目前只有規格草案 |
| policy 查詢 | 🔴 | policy 模組（拓撲五模組之一）NOT-BUILT |

**誠實結論**：L2 要讀的四類查詢，只有 hub 查詢有雛形，其餘三類都卡在 OP-3／OP-4 還沒開工。這不是補端點就好，是要先把那兩個紅線大工程做完。

---

## 三、建議的落差補強順序（只建議、不施工）

1. **可先獨立做、不擋人**：metrics 端點、AuditEvent 讀取 API 設計（先確認事件有無落盤）。
2. **擋於 OP-3→OP-1**：跨系統識別碼、subject 查詢。
3. **擋於 OP-4**：SSO、RBAC+能力 overlay、consent 查詢、能力印章蓋章。

> 全部標【估計】；真正週數與開工順序，待 Wilson 開 integration intent + Contract B v1.1 凍結後依實際 backlog 再定。本清單不改任何契約、不改 schema、不施工一行。

---

## 四、落差統計

- ✅ 已做並測：1（租戶印章）
- 🟡 一半 / 方向已定：4（能力印章、metrics/health、audit、SSO、RBAC——其中 health 已做、metrics 待補）
- 🔴 未做：跨系統識別碼 + subject/consent/policy 三查詢

核心訊息給 L2：**長照的「身分、租戶、物件授權」地基穩；但 L2 要的「跨系統解析、認證 SSO、分項同意、policy」全部還沒開工，且卡在 OP-3／OP-4 兩條紅線大工程。L2 設計圖要把這個依賴畫進去。**
