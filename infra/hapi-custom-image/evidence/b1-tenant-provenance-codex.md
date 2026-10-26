# B1 Tenant/Provenance per-entry — Codex 安全複審 evidence

> 整合輪 Stage 1 B1（Minor1＋Minor2＋Major1）非作者異質安全複審存證。
> 審查者＝Codex（codex exec，read-only sandbox）。本 session task id＝`btbolv97b`。
> 審查範圍＝**只審受影響範圍**：tenant per-entry 唯一性／DELETE pointcut／Provenance.target 歸屬。Major2（使用者歸屬）＝已知殘留、不在範圍。

## VERDICT
**PASS（本輪範圍）｜Critical 0／Major 0／Minor 0｜NEW VECTOR 1（Minor、範圍外）**

## 逐項
1. **Minor1 PASS**：`TenantProvenanceGuard.rawTenantTags` 保留重複及空白 code、先按原始數量判唯一；兩個同碼、合法＋空白 code 均不再假通過。
2. **Minor2 PASS**：DELETE hook `(IBaseResource, RequestDetails)` 接線符合 HAPI FHIR 7.4.0 Pointcut 契約；實際資源跨租戶會擋；null 略過可接受為縱深限制（主租戶 token／partition 仍把關）；真 hook 觸發屬已揭露 E2E 驗證債。
3. **Major1 PASS**：`PatientCompartmentGuard.checkProvenanceTargets` 對非 Patient、他病人、空白／無 literal 均 fail-closed；僅 `Patient/<launch>` 通過。

## NEW VECTOR（Minor、範圍外、另案）
- **`AuditEvent.entity.what`** 可同時帶本人 Patient 與他資源（如 `Observation/他人`）；現有深掃忽略非 Patient 參照 → 同 Major1 類型的縫。FHIR R4 確認該欄位可指任意資源。
- 建議：控制中樞另開小任務補 `AuditEvent.entity.what` 專屬檢查（比照 checkProvenanceTargets）。
- **已補（2026-10-26，commit `9ef97b5`）**：`PatientCompartmentGuard.checkAuditEventEntities`，patient-scope 下 entity.what 非 `Patient/launch`（他病人/非 Patient 他資源/無 literal）→fail-closed；maven 97/97 綠（+3 故意違規測試）。
- **Codex delta 審（task `bhpxht77h`）＝PASS WITH MINOR｜Critical 0／Major 0／Minor 1／NEW VECTOR 0**：entity.what 歸屬閉合；AuditEvent 其他 Reference（agent.who/agent.location/source.observer）屬行為者/來源脈絡，Patient 型已由主深掃擋、非 Patient 歸 Major2 殘留，無新跨病人資料面。
  - **Minor（新）→已修（裁 A，commit `2593b4b`）**：合法本人**版本參照** `Patient/<launch>/_history/<vid>` 原被 `normalizePatientLiteral`（id regex 不含 `/`）誤擋＝過嚴誤殺（非洩漏）；同根影響 checkProvenanceTargets 與 compartment 主深掃。修法＝normalize 前安全去除結尾 `/_history/<vid>` 版本段（比照 BFF `normalizePatientRef`）。行為變化＝本人版本參照 擋→放（更正確、非放寬安全；他病人版本參照去版本後 id 仍為他人→照擋；dot-segment 無 _history 不受影響仍 fail-closed）。+4 正反測試（本人版本→過、他病人版本→仍擋，涵蓋一般 compartment＋AuditEvent）。**maven 101/101 綠、零回歸**（既有 V10 dot-segment 等全保留）。依 Codex delta 明示方向實作；此修實作未經 Codex 獨立重審＝輕度驗證債（低風險 bounded，正反活證已含他病人版本仍擋）。

## 自測佐證
- maven（node 無關，真 FhirContext.forR4 parse，不起容器）：`mvn -o -B test` → **94/94 綠、0 failure/0 error、BUILD SUCCESS**（作者親跑）。
- Codex 受環境限制未獨立重跑 Maven，依新鮮 Surefire 報告確認 94/94。

## 已揭露殘留（非本輪範圍）
- **Major2 使用者歸屬**：`Provenance.agent.who==token actor` 需強制 token 帶 `fhirUser` claim＝動 token 契約（Keycloak mapper＋BFF/前端）；排獨立 auth-infra 任務。本輪 (c) 使用者面僅「已認證」；agent 偽造他人＝具名殘留（審計歸屬可偽造、非資料外洩）。
- **真 HAPI transaction E2E**：hook 真觸發＋第二筆拒→整批零落地（原子 rollback）＝驗證債；控制中樞裁本輪不重 build stack。
- **AuditEvent.entity.what NEW VECTOR**（見上）。

## 關聯 commit
- B1 三修碼＋Minor1 測試：`210b070`（控制中樞定版）。
- Major1 測試（Provenance.target 活證 +30 行）：`32180a9`（控制中樞裁 A 以明確單檔路徑接管，在 210b070 之上；驗證 staged 僅此檔、p0b Stage2 在製檔保全未碰）。
