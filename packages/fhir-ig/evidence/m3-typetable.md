# M3 前置扁平型別表（src/typeTable.ts → output/types.json）— Codex 複審證據

> 狀態＝**Codex R1 退修已修到可交付點、本機全綠、self-check 強化**；R2 Codex 依控制中樞「收尾/token 省」未自跑＝verification debt，待控制中樞複跑＋（如需）R2。p0b 可用此版整合（去識別關鍵自檢已過）。

## 產物
- `output/types.json`：73 profile、499 element rows。flat[] 唯一鍵=profileUrl+elementId（extension slice 另有 extensionUrl=實例 extension.url）；每筆 types[含 Reference targetProfile/targetBaseType，未知 canonical→targetProfileUnresolved 不猜]；extension slice 附 extensionValue(背後資料型別)；未收緊元素 requiresBaseLookup:true。
- coverage.failClosedContract 明示 M3 須 fail-closed（未列/requiresBaseLookup/unresolved 一律視為需查 base，不得當無型別）。

## Codex R1 退修 → 修（3 Major+1 Minor，全成立）
- 🔴 漏載 `structuredefinitions/extensions/`(53 Basic 欄位 ext，含 9 Reference) → extFiles 併載兩個 ext 目錄；extensionDefsLoaded 11→**64**。BedAssignment.patient→Patient、Incident.subject→Patient、PayrollRun.approvedBy→Practitioner 現已回解。
- 🔴 flat 無法對應實例 ext → 每列加 elementId + extensionUrl（實例 extension.url）+ profileUrl（唯一鍵）。
- 🔴 空 types 未標 → 加 requiresBaseLookup:true（154 列）+ coverage.failClosedContract。
- 🟡 未知 canonical fallback 猜型別 → baseTypeOf 只用本地 map，未知→targetProfileUnresolved(不猜，fail-closed)；現 unresolvedTargetRows=0。
- self-check 強化：直接斷言 9 Basic Reference(BedAssignment/Incident/PayrollRun…)+supervisor→PractitionerRole 回解、ext defs≥60。

## 本機新鮮證據（修後）
- tsc 0／npm run typetable：73 profile/499 rows/**64 ext defs**/self-check PASS／full build 全 0（validate 0 問題、term ALL PASS、無回歸）。
- coverage：extensionDefsLoaded=64、requiresBaseLookupRows=154、unresolvedTargetRows=0。
- 抽樣：BedAssignment-patient→Patient、PayrollRun approvedBy→Practitioner、supervisor→PractitionerRole、DiagnosticReport.subject→Patient/.result→Observation。

## 覆蓋（誠實）
- 由 differential + extension value[x] 展開，**非完整 R4 snapshot**；base-inherited 元素型別不在 differential、以 requiresBaseLookup/未列表示，M3 須 fail-closed 查 R4 base。完整 snapshot=官方 validator 職責(java 殘留)。

## 殘留
- 🔴 R2 Codex 未自跑(收尾/token 省)＝verification debt；待控制中樞複跑＋（如需）R2。
- 🟡 完整 snapshot（base 繼承元素型別）需官方 snapshot generator（java 殘留）；本表以 fail-closed 契約涵蓋。
