# i18n Wave 2 — Batch 2-F evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-F（驗證訊息 error-key 重構，高風險隔離單審；一鍵英文地基收尾）

## 判定行（供控制中樞複核）
```
BATCH=2-F STATUS=非作者複審通過(待整合終驗) BUILD=pass TEST=204pass MUT=killed(hook任一分支改回硬編中文→窮盡key測轉紅; locale鏡像drift→drift測轉紅) LOGIC=unchanged DISPLAY=equivalent DESENS=NO-break LAYOUT=no-change CODEX=R1退修→R2通過(0C/0M/1m, bcwckip8b)

## follow-up（非 2-F 範圍，報控制中樞）
- Codex R2 MINOR：useAssessmentForm 的 barthel 錯誤容器 b 為一般物件 {}（非 Object.create(null)），own `__proto__` 寫不進 barthelUnknown，與「任何未知 key 一律報錯」註解略不符；屬非 UI 可達竄改路徑。此為既有原型安全缺口，修它＝改驗證容器＝越 2-F「邏輯一字不動」範圍 → 不在本批改，建議另立小修 follow-up（對齊 careplan/schedule 已用的 Object.create(null)）。

## Codex 輪次
- R1(b9yrs1lc4)：退修 0C/2M/2m — hook-key 測非全分支(未測 key 改中文可存活)；en 測未涵蓋全部 key＋頁面屬性。MINOR：AssessmentPage:74 unknown Barthel 未具體呈現、頁面渲染紅未重現。
- R2 作者處置：hook-key 測改「全分支窮盡」(intake 13+assessment 4+careplan 5+schedule 8 分支逐一斷言 error-key)；en 測改「迭代全部 30 key 皆回退中文不洩 key」；新增 intake 頁面層測(送出顯錯→切 en→仍中文、innerHTML 無 raw errors. key)。變異實證：welfare(先前未測分支)改回中文→窮盡測轉紅；locale drift→drift+頁面測轉紅；還原 204 綠。
- 殘留 MINOR：AssessmentPage unknown Barthel 錯誤為竄改注入路徑(無對應欄位)、UI 不會渲染 → 保留原樣（非 UI 可達路徑）。
```

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/state/useIntakeForm.ts / useAssessmentForm.ts / useCarePlanForm.ts / useScheduleForm.ts — validate* 的錯誤「訊息值」由中文字面改為 i18n error-key（errors.*）；**判斷式/白名單/分數日期規則/錯誤拆欄一字不動**。
- src/i18n/locales/zh-Hant.ts — +errors.*（intake/assessment/careplan/schedule；value 逐字鏡像原 hook 中文）。
- src/pages/IntakePage.tsx（errOf 內 t()）、AssessmentPage.tsx（show 內 t()）、CarePlanPage.tsx（te 包裝 title/tasks/goals._）、SchedulePage.tsx（show 內 t()）— error-key → t() 呈現；動態 key 以 as ParseKeys 局部放行。
- src/__tests__/i18n.test.tsx — +3 任務綁定測試。

## 鐵規（驗證邏輯不動＋顯示等價）
- 🔴 LOGIC 不動：只改「訊息值」為 key；哪欄報錯、enum 白名單(inSet)、巴氏分數集、日期/時間規則、起訖順序、roster 合法性、錯誤拆欄全未改。既有各 hook 單元測（truthy/undefined）＋頁面即時驗證/送出 fail-closed 測全未改仍過。
- DISPLAY 等價：頁面以 t(key) 呈現、locale 逐字鏡像 → 畫面中文與重構前完全相同（既有 getByText(中文) 測全過）。
- drift 等價測：30 個 error-key 經 t() 皆逐字等於原中文。

## 去敏／行為／版型
- 去敏 NO 破壞：error-key 不含任何個案/人員敏感值；roster/opaque/遮罩不受影響。
- 無業務流程改動；無版型改動。

## 證據（fresh）
- `npm run build`：通過（tsc 乾淨；所有 error-key 經 ParseKeys 型別驗證存在，locale 缺 key 會編譯錯）。
- `npm run test`：203 passed（i18n 11→14；其餘 9 檔全未改仍過）。
- `npm run test:mutation-proof`：通過。
- 任務綁定變異擊殺：(A) useIntakeForm e.name 改回硬編 '請填個案姓名' → 「hook 回傳 key」測轉紅；(B) locale errors.intake.name 改值 → drift 測＋頁面渲染測轉紅；還原後 203 綠。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-F submitted、待回；控制中樞整合期合併複跑 2-A~2-F 終驗。
- 🔴 Gate#11 活體整合 on-hold（照令不動）。
- （Wave 2 至此＝頁面文案 2-A~2-E ＋ 驗證訊息 2-F 全外部化，一鍵英文地基完成。）
