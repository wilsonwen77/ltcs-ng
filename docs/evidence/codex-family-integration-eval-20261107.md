# Codex 家族三系統整合總評估（異質第三方）— 2026-11-07

> 委託：長照 NG0 控制中樞（Wilson 指示打包丟 Codex 總評估）。
> 執行：`codex exec --sandbox read-only`，Codex v0.153.4、model gpt-5.6-luna、session `01a1b346-988c-7513-8ec9-5b2c09baac24`、exit 0。
> 輸入包：`scratchpad/codex-family-eval-packet.md`（三方身份＋目標需求＋兩凍結契約＋設計決議＋NOT-BUILT＋OP-1~13）。
> 完整原始輸出：`scratchpad/codex-eval-output.log`（1218 行）。本檔為忠實精華摘錄，非改寫。

## ① 總評：🟡 具備良好骨架，尚未達可營運整合
- hub-mediated 由 NG0 統一轉送，適合三方、避免 N×N 失控；Contract A/B 方向合理、已禁影像/原始座標/未授權解析。
- Device 三面拆分基本乾淨，但「同一設備既是固定資產又產生醫療遙測」要用**多重投影**、不是硬選單一 owner。
- **最大風險不是契約格式，而是「契約已凍結但 enforcement 尚未完成」。**
- 明房/排車/跌倒/離床/遙測事件，還缺生命週期、重送、去重、撤銷與責任歸屬規則。

## ② 逐項
1. **拓撲 🟢 正確、但 NG0 是高影響單點**：建議 NG0 邏輯唯一 hub、實作拆 ingress/policy/resolver/outbox/projection 五個可獨立退化模組；事件分級（安全同步、盤點/位置非同步）；每事件帶 event_id/occurred_at/received_at/source_version/idempotency_key/重送次數/處置狀態；NG0 故障時 LC1/PQ2 只暫存 opaque、不得自猜 subject 或直寫。
2. **Device 三面與 asset_id 🟡**：同一實體設備＝一個 physical device、三個責任面各持 operational projection，NG0 持 canonical identity。**asset_id 解法 A 有兩漏洞**：①subject_kind=none 只擋當下、不防 binding 事後變更；②asset_id 重用/移交/撤綁/跨 installation 時舊事件會錯套新 subject。**須補**：binding valid_from/valid_to、binding version、asset_id 不可重用（重用產生新 generation）、resolver 以「事件發生時間」解析、無法確定歷史 binding → quarantine 不得丟給別的 subject。
3. **Capability manifest 🟢 健全、但三層紅線不夠**：再加 ④執行期 policy check（每事件依 tenant/capability/purpose/subject type 再判）⑤路由後驗證（寫 FHIR 前再查 destination/resource/scope/forbidden）。manifest 欄位要擴（producer/schema ver/contract ver/event types/allowed FHIR resources/allowed subject kinds/data classification/purpose/retention/default disabled/forbidden tenant+purpose/deprecation）。**紅線能力不能只是「不出現在 UI」，要在 server-side allowlist 中不存在可啟用路徑；UI 隱藏是體驗防護、不是安全控制。**
4. **隱私/合規 🟡 合流風險被低估**：去識別 asset_id≠低風險（定位時間+床位+活動+心率+步態可重建個人生活模式）。須補 purpose limitation、時空精度降級、consent 撤銷即時性+既有資料處置、break-glass 審核、location+medical telemetry 的 join policy（預設不得跨域合併）、export/bulk/analytics/cache/log/DLQ 同套租戶+Consent、遙測資料品質。真正邊界＝`tenant→purpose→subject scope→resource scope→time validity→consent→action`。
5. **上層治理層 🔴 目前最需補強**：建議**獨立治理 owner、NG0 作技術承載**；不建議 NG0 單獨兼任所有治理（它同時是 hub+資料權威+主要受影響者、易把自身需求當家族標準）；**不必立刻新增施工 session**，但要有獨立 Integration Governance owner/工作流、與三 repo writer 分離；治理 owner 只維護整合 canonical/版本/決議/相容矩陣、不直改 LC1/PQ2 repo；跨 repo 契約變更先由治理 owner 出 v1.1 decision 再各自實作。
6. **遺漏項**：事件去重/排序/重送/過期/quarantine；位置事件 ack+處置+關閉理由；明房 FP/FN+感測離線+人工覆核；排車 request/accept/assign/arrive/cancel/no-show 狀態機；設備生命週期（註冊/啟用/校準/維修/遺失/退役/轉交）；PQ2 遙測單位/時基/校準/品質/模型版本；分析結果 vs 原始 Observation 區分；告警升級+值班責任；iPad 離線弱網；三方 correlation/trace/audit；Contract B phase2 Location/Observation/history/撤銷；真 HAPI/OIDC/SMART 端到端。
7. **優先級**：
   - 短期 demo：單租戶+測試資料+受控 API；完成 Contract A + phase1 Flag；示範「勾能力→LC1 發事件→NG0 ingest→長照 UI 顯示」；明標 NOT-BUILT、不模擬正式 Consent/醫材。
   - 中期試營運：先完成 NG0 resolver/SMART-OIDC/分項 Consent/LC1 egress；capability manifest v1.1 + server-side policy；先上 bed-occupancy-realtime/fall/bed-exit 三類、排車另以狀態機；真租戶隔離/重送/DLQ/告警/iPad 弱網測試。
   - 長期正式：PQ2 醫材依 FHIR Device/DeviceMetric/Observation + IEEE 11073 PHD 正式 profile；三方 conformance 測試；NG0 高可用/outbox/災復/稽核/保留策略；**VR/廣場舞/遊戲/寶可夢地圖放體驗層、不得反向污染核心照護與安全契約**。

## ③ 最關鍵 3 個待決
1. 誰正式持有 resolver/Consent/SMART-OIDC/跨域 join policy？→ NG0 實作、獨立治理 owner 定政策。
2. 上層治理 owner 是否獨立於 NG0 runtime writer？→ 建立獨立治理職責/session、但不必新增平行施工 session；NG0 暫代受約束 registry owner、不能單方改 Contract A/B。
3. Contract B v1.1 如何定義事件生命週期與 Device 三面資料模型？→ 先凍結 binding version/事件去重/時間有效性/撤銷/DeviceMetric-Observation 對應/phase2 Location，再開正式施工。

## ④ 上層治理層架構建議
```
Integration Governance Owner
   ├─ Canonical contracts / manifest / policy
   ├─ Compatibility + decision registry
   └─ Cross-system conformance tests
        ┌────────┼────────┐
       NG0      LC1       PQ2
       hub     adapter   adapter
```
治理 owner 管「規則與驗收」、NG0 管「hub runtime」、LC1/PQ2 管各自領域與 adapter；三方不互寫對方 repo；跨界需求先進治理 registry 再各自落地。治理 owner 可由 NG0 控制中樞**暫代**，但必須是「受約束的 registry owner」、非任意裁判。

## 誠實紅項
Codex 明述：目前只能評定「設計健康」、**不能評定「整合已完成」**；所有 NOT-BUILT 大門仍是正式開通的阻擋條件。未驗證：真 HAPI/IdP/多租戶/弱網/事件重放/撤銷後資料行為。
