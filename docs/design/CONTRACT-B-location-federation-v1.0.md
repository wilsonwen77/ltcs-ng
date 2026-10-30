# Contract B — 定位 ⇄ ltcs-ng hub ⇄ PLE-Q 三方 Location Federation v1.0（frozen）

> 狀態：**v1.0 FROZEN**（2026-10-31 台北）｜專案：ltcs-ng（FHIR hub＋人員/機構主檔＋asset_id↔subject 關聯權）
> 三方：location（RTLS 定位源）、ltcs-ng（FHIR hub）、PLE-Q（健康遊戲/遠距/體適能消費方）
> canonical sha256 = **b19e6dd6cf6f10bb178adf174d759fd2a59acab98e49f2d5cb8262651b0e2752**（6021 bytes，三方一致）
> 凍結後任何變更一律走 **v1.1 另提**，不動 v1.0。

## 凍結依據（三方互記）

| 方 | frozen 依據 |
|---|---|
| ltcs-ng | 本檔入庫 commit（見本次 commit）；Wilson 2026-10-31 於 ltcs-ng session 本人「Go」授權凍結 |
| location | docs/design 凍結 commit **7ef47ca**（已 push origin/main）；Wilson 於定位 session 親述「全做」 |
| PLE-Q | Contract B 凍結 commit（待 PLE-Q 同步後補記；Contract A 參照 0102745）|
| 共同 | canonical sha256 **b19e6dd6**（三方各自 Read 原檔實算一致）；三方帳本 canonical+sha256 互記，與 Contract A（403c4046）獨立 |

## 契約要點（canonical b19e6dd6 之摘要；正規內容以 canonical 原檔為準）

- **資料主權**：位置+座標→定位平台；人員/機構主檔＋asset_id↔subject 對映→ltcs-ng；生理/姿態→PLE-Q。
- **subject-identity**：定位只送 opaque asset_id（非 FHIR id）＋選填 external_ref；**asset_id↔subject 解析只在 ltcs-ng hub**；subject 可為 Patient（住民）或 Practitioner（人員調度）；定位不持真名；PLE-Q 永不拿 asset_id↔真名對映。
- **路由 hub-mediated**：定位→FHIR egress gateway（frozen-not-built）→ltcs-ng hub（單一真實來源、逐物件授權、fail-closed）→PLE-Q 及其他消費方；消費方經 hub 讀、不點對點（無 N×N）。
- **FHIR 承載分期**：phase1(v1.0)=FHIR Flag（安全事件 fall/bed-exit/zone-exit/wander-out；category=safety、subject=hub 解析後、detail=floor/zone）；phase2(v1.1)=Location+Observation。判讀留照護端；category 隔離不與臨床/體適能/36 量表互撈。
- **紅線**：去識別（無真名、opaque、不輸出原始座標軌跡）；consent fail-closed；租戶 server-stamp＋RLS、跨租戶擋；粒度 zone/floor 對未授權者，精確座標需同意且留定位平台；不寫 Condition。
- **三方帳本**：各方存 federation-ledger（version/status/sha256/各方 frozen commit）；sha256 互比、不一致告警；版本升級→三方重算→Wilson 三 session GO→同步凍結→更新帳本。

## 依賴閘門（NOT-BUILT，凍結契約不等於開通；各屬 L 級待 Wilson）

- location FHIR egress gateway（frozen-not-built）
- **ltcs-ng asset_id↔subject 解析元件（對映表＋解析端點；schema＋隱私 L 級；尚未建）**
- ltcs-ng SMART-on-FHIR / OIDC 授權伺服器＋分項 Consent（尚未建）

已存在（減少建置）：ltcs-ng Flag-based 定位告警看板（location 模組）支撐 phase1 Flag。

## PoC 與真實通道

PoC＝FHIR Flag Bundle 檔案交換；真實資料流待 egress gateway＋authz 大門＋Consent 建成。

## 變更控制

v1.0 凍結。任何欄位/碼/承載/約束變更 → 開 v1.1 提案、三方重算 canonical、Wilson 三 session GO、同步凍結、更新三方帳本。
