# i18n Wave 2 — Batch 2-C evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-C（開案後評估 AssessmentPage 遷移，鐵規 A）

## 判定行（供控制中樞複核）
```
BATCH=2-C STATUS=非作者複審通過(待整合終驗) BUILD=pass TEST=195pass MUT=killed(barthel/CMS/身障 value=t()、label=o.label、opts多餘key 皆轉紅) WIRE=unchanged(巴氏分數0/5/10/15 + CMS/身障中文 wire 不動) DESENS=NO-break LAYOUT=NO-change CODEX=R1退修→R2退修→R3通過(0C/0M/0m, byz2ouzty)
```

## Codex 輪次
- R1(bcby1xhnc)：退修 0C/2M — distinct-en 未覆寫 enums.cms/disability 且只弱驗 CMS（CMS+身障 value=t() 變異存活）；drift 未比 opts 外層 key。
- R2(bgxfvasb0)：退修 0C/2M — 🔴 測未斷言巴氏 option label（label:o.label 存活）；CMS/身障 label 只 .some()（只翻第一項存活）。
- R3(byz2ouzty)：通過 0C/0M/0m。巴氏 option 與 CMS/身障皆改完整 value+label 陣列精確斷言；drift 三層雙向。變異實證：value=t()、label=o.label、opts bogus key 皆轉紅、還原綠。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/pages/AssessmentPage.tsx — 標題/intro/formAria/分區×2/巴氏 item label×10/選項 label/總分列(含 <strong>)/CMS/身障 label/placeholder/驗證提示/送出+送出中+取消 → t()；巴氏選項 value=分數 wire 不動、label=t()；CMS/身障重用 enums.* 映射。
- src/i18n/locales/zh-Hant.ts — +assessment.*（chrome + items×10 + opts；items/opts 的 zh value 鏡像 hook BARTHEL_ITEMS 原顯示文字）。
- src/__tests__/assessment.test.tsx — +3 任務綁定測試。

## 鐵規 A（契約/驗證不動）
- 🔴 巴氏選項 value 恆為分數 wire（0/5/10/15）：useAssessmentForm 的 BARTHEL_ITEMS/ALLOWED/驗證/總分邏輯未動；AssessmentPage 選項 value=o.value(分數)，只有 label 經 t()。
- CMS/身障重用 enums.* 映射，value=中文 wire 不動。
- 動態巴氏 key 以 `as ParseKeys` 局部放行（it.key 型別為 string）；靜態 key 全檢；locale↔hook 等價與鍵雙向一致由 drift 測兜底。

## 去敏／行為／版型
- 去敏 NO 破壞：評估頁本就不含姓名/自由文字；opaque 導頁守衛、真名不進 URL、fail-closed 未動。
- 無業務流程改動；總分列 <strong> 版型保留（totalBefore/<strong>/totalAfter）；中文顯示逐字等價。

## 證據（fresh）
- `npm run build`：通過（tsc 乾淨）。
- `npm run test`：195 passed（assessment 32→35；既有巴氏驗證/總分/去敏/冪等測全未動仍過）。
- 任務綁定變異擊殺：AssessmentPage barthelOpts value 綁 t() → distinct-en「巴氏選項 value 恆為分數 wire」測轉紅（＋既有驗證測亦紅）；還原後 195 綠。
- drift 測：zhHant.assessment.items/opts 與 hook BARTHEL_ITEMS 的 label 逐一等價、鍵雙向一致。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-C submitted、待回。
- 🟠 2-D(CarePlanPage)/2-E(SchedulePage) 未遷移；2-F error-key 重構隔離最後單審。
- 🔴 Gate#11 活體整合 on-hold（照令不動）。
