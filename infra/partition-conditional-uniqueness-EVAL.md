# 評估：HAPI partitioning 下 conditional-create / 唯一約束 的租戶隔離

> 來源：Lane-B 轉來 2 條 infra 殘留（2026-10-23）。狀態：**評估/規劃（不改運行中 HAPI）**。
> 作者：Lane-I。對齊 ADR-002（HAPI 原生 partitioning 做伺服器層租戶隔離）。

## 0. 結論先行
- 本機 HAPI **v7.4.0 schema 已 partition-aware**（實證：見 §1）→ 純寫入的跨租戶 PK 撞（社群 issue #6033）在 7.4 應已解決。
- 真正風險在**「conditional If-None-Exist 的內部 match 搜尋、與 unique 約束，是否以『請求租戶的 partition』為界」**。這取決於 `include_partition_in_search_hashes`（預設 false）與 partition 讀取範圍，**須實測 2-partition 對照確認**。
- 建議：規劃啟用 partition-in-search-hashes + 跑受控測試；**先不改運行中**（需 reindex、且 backend 整合測試共用 HAPI）。

## 1. 實機 schema 證據（唯讀查 ltcsng-pg, 2026-10-23）
```
HFJ_RES_SEARCH_URL (conditional-create dedup 表)
  PRIMARY KEY (res_search_url, partition_id)   ← partition_id 在 PK
  欄位含 partition_id NOT NULL, partition_date
HFJ_SPIDX_TOKEN (identifier 等 token 搜尋索引)
  含 partition_id, partition_date 欄
```
→【實測】儲存層已把 partition 納入 dedup PK 與索引；同一 conditional search URL 可在不同 partition 各存一列（不會互撞）。社群 issue #6033（跨 partition conditional-create 撞 PK）在 7.4 的 schema 已不成立。

## 2. 殘留 #1（🔴 重要）：If-None-Exist / conditional 搜尋跨 partition 命中
- Lane-B 實測：B 用同鍵 conditional 曾命中 A 的台帳（已由 BFF 租戶 `_security` + 出口 enforce 緩解）。
- 分析：dedup 表雖 partition-aware，但 **conditional-create 會先跑一個 match 搜尋**；該搜尋是否被限制在「請求 partition」取決於：
  - partition 讀取攔截器是否對內部 match 搜尋也加 partition 條件；
  - `hapi.fhir.partitioning.include_partition_in_search_hashes`（PartitionSettings.includePartitionInSearchHashes，**預設 false**）——啟用後 partition id 併入 search hash，搜尋/match 以 partition 為界。【推論：7.4 仍須明示啟用；須實測】
- 風險等級：高（跨租戶可見＝IDOR）。目前 BFF 層已緩解，但**伺服器層應自足**（ADR-002 精神：隔離落在 HAPI）。

## 3. 殘留 #2（🟠 升級項）：claim-idempotency identifier 唯一約束
- 需求：lock-free 並發去重 → 對 claim identifier 設 DB 層 uniqueness（HAPI unique combo SearchParameter + `sp-unique` 擴充）。
- 已知陷阱（社群 2021 thread）：partitioning 下 unique 約束曾**跨所有 partition 套用**（P1 的 123 擋 P2 的 123）。對多租戶我們要的是**每租戶唯一**，非全域唯一。
- 關聯：同樣取決於 partition 是否併入 unique 索引 hash。啟用 partition-in-search-hashes 後，uniqueness 可望**每 partition 獨立**（符合每租戶去重）；否則全域唯一會誤擋跨租戶同 id。【推論，須實測】
- 代價：新增 unique combo SP 需 `$reindex`（運行成本）；8.x 對此有效能優化與 reindex 失敗語意強化（我們在 7.4，須評估）。

## 4. 建議（可施工計畫，待窗口）
1. **確認/啟用** `hapi.fhir.partitioning.include_partition_in_search_hashes=true`（在自建 image/compose env），使搜尋與唯一索引以 partition 為界。
   - ⚠️ 啟用會改變 search hash → **須對既有資料 `$reindex`**；且**改 HAPI＝影響 backend 整合測試**，須協調窗口。
2. **受控測試（與 Lane-B 合跑）**：
   - T1 conditional-create：在 partition A 建 identifier=X 的台帳；到 partition B 用 `If-None-Exist: identifier=X` 建 → **應在 B 新建、不命中 A**；B 搜尋 identifier=X → 只見 B 自己。
   - T2 unique SP：對 claim identifier 設 unique combo SP；在 A、B 各建相同 claim id → **兩租戶皆成功（每租戶唯一）**；同租戶重複 → 被擋。
   - 每項含「故意違規被擋」實證（跨租戶可見/同租戶重複）。
3. 若啟用 partition-in-hashes 無法滿足每租戶唯一語意 → 退回「BFF 層去重 + HAPI 出口 enforce」為主、記為 defense-in-depth。

## 6. 殘留 #3（Lane-B ② 轉入）：搜尋索引即時性（async vs sync）
- Lane-B 觀察：search-after-write 非即時、數秒延遲；對 reconcile 偏安全（少報→漏關），但新建告警短暫不在快照，且影響 conditionalCreate 去重。
- 技術事實（我方 config）：compose **未設** `hapi.fhir.advanced_lucene_indexing`（Hibernate Search/Lucene fulltext）→ 預設**關**。因此：
  - 標準 JPA SearchParameter 索引（token/identifier/date 等，HFJ_SPIDX_*）是**同步、與資源寫入同一交易** → 寫完即可被 identifier 搜尋命中（conditionalCreate 的去重走這條，理應即時）。【推論：以 HAPI JPA 預設行為，須窗口實測】
  - ⚠️ 但 backend 實測（flags.controller.ts:158 註解）：**HAPI 對 Flag 的 identifier 搜尋對剛建資源延遲數秒**——這是 token SP、理應同步，與上述「同步」預設**衝突**。故不能假設一律同步，窗口須對 **Flag/identifier 這條路徑**實測（可能此 HAPI/此資源型別有特定索引行為，或版本差異）。
- 行動：窗口時實測「寫 Patient→立即 `If-None-Exist: identifier=X` / 搜 identifier=X 是否即見」；與 Lane-B 釐清延遲的實際來源（哪個 search param/端點）。若確為某非同步路徑 → 評估對應設定；否則於 runbook 註記「標準 SP 同步、延遲源在他處」。

## 7. 殘留 #2 併 #3 的交互（極端並發 conditionalCreate 重複）
- 若索引即時性有疑 + 無 DB 唯一約束 → 極端並發同鍵 conditionalCreate 可能各自判「無匹配」而重複建立。
- 收斂：啟用 partition-in-hashes 後對 claim identifier 設 **unique combo SP**（§3）→ DB 層每租戶唯一，並發重複由唯一索引擋下（第二筆失敗）。這才是 lock-free 去重的伺服器層自足解。

## 8. 實測確認（2026-10-24，Lane-I，partition-in-hashes 已啟用後）
受控 2-partition 真 HAPI 實測（出站 token A/B、直打 HAPI、唯讀+臨時資源）：

- **partition-in-hashes**：✅ 已啟用且對 **conditional match 搜尋生效**——B 用同 identifier 條件建立，其 match 搜尋**未命中 A 的資源**（EVAL §2 擔心的 IDOR／跨租戶可見 **已解、無洩漏**；【推論】升【實測】）。
- **唯一約束（item 1）**：✅ **DB 層硬約束存在**＝`hfj_res_search_url` PK `(res_search_url, partition_id)`。本租戶同鍵重放：A1=201 建立、A2=200 去重命中（exactly-once）。並發同鍵由此 PK 擋第二筆（claims 並發測試：createdCount≤1）。
- **跨 partition If-None-Exist（item 2）**：🟠 **伺服器層對 dedup-cache「寫入」未 partition 化**——實測 bare `If-None-Exist: identifier=system|value`（無租戶條件）時，A、B 的 match-URL 列**都以 `partition_id=-1`（DEFAULT）寫入** `hfj_res_search_url` → 跨租戶同 match-URL 撞 PK，B→**409**（HAPI-0550 duplicate key）。**非資料洩漏**（B 被拒、未取得 A 資料），但 bare 條件建立非「每租戶獨立」。
  - ✅ **BFF 已緩解（defense-in-depth，符 §4-3）**：claims.controller 的 `ifNoneExist` **併入租戶 `_security`**（`identifier=…|KEY&_security=<tenant tag>`）→ A/B 的 match-URL 字串相異 → 不撞 PK → B 正確建自己一筆（claims 真 HAPI 測試「跨租戶各自獨立」b1.created=true 通過）。
  - 結論：**生產路徑（BFF）正確＝每租戶獨立去重**；**伺服器層對 bare 條件建立非自足**（ADR-002 理想未全達，但 match 搜尋已隔離＝無 IDOR）。欲伺服器層全自足需 HAPI 8.x 行為或對 match-URL 寫入加 partition（屬破壞性+reindex，低優先）。

### 結論更新
- item 1 唯一約束：**已具備（DB PK）**，per-tenant 唯一由 BFF `_security` 達成。
- item 2 跨 partition If-None-Exist：**搜尋/match 已隔離（無洩漏）**；dedup-cache 寫入 bare 會跨租戶撞鍵，**BFF `_security` 已緩解、生產路徑正確**；伺服器層自足列**低優先殘留**。
- partition-in-hashes：**已啟用且生效**。
- 紅線：全程**零跨租戶資料洩漏**（B 僅被 PK 拒、未見 A 資料）。未改任何 runtime 設定（純實測）。

## 5. 紅線 / 排程
- **不改運行中 HAPI**；啟用設定 + reindex 屬破壞性/影響 backend → 排進 Gate5 切換窗口或獨立窗口，**事前 SendMessage 控制中樞 + Lane-B 協調**。
- 本評估為規劃，未動任何設定；結論中的 partition-in-hashes 行為標【推論】，以 §4-2 受控測試為準。
