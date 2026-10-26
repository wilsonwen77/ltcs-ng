# Follow-up（S）evidence — useAssessmentForm 原型安全對齊 (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / lane: Lane-F frontend
> 來源：Codex 2-F R2 MINOR；控制中樞准 S 級單獨小修。

## 判定行（供控制中樞複核）
```
FOLLOWUP=assessment-proto STATUS=Codex功能通過0C0M0m(診定需Wilson僅因無git基線) BUILD=pass TEST=205pass MUT=killed(容器改回{}→原型注入測轉紅) SCOPE=S(僅錯誤容器原型安全+1測,其他驗證邏輯不動) DESENS=NO-break CODEX=0C/0M/0m,唯一未閉合=工作目錄無.git逐字diff(全批共通既有殘留,整合期涵蓋)
```

## 範圍（實際 targets）
- src/state/useAssessmentForm.ts — barthel 錯誤容器 `b` 由 `{}` 改 `Object.create(null)`（對齊 careplan/schedule 既有作法）。其他驗證判斷式/白名單/分數/總分一字不動。
- src/__tests__/assessment.test.tsx — +1 原型注入測：以 JSON.parse 製 own `__proto__` key → 斷言 e.barthel own `__proto__` === 'errors.assessment.barthelUnknown'。

## 證據（fresh）
- `npm run build`：通過。
- `npm run test`：205 passed（assessment 35→36；其餘未改仍過）。
- 變異擊殺：容器改回 `{}` → 原型注入測轉紅（own `__proto__` 寫不進、錯誤遺失）；還原後 205 綠。

## 說明
- 修正 Codex 2-F R2 MINOR：原「{}」容器使 own `__proto__` 竄改 key 寫不進 barthelUnknown，與「任何未知 key 一律報錯」註解不符。改 Object.create(null) 後一致，原型污染防禦與 careplan/schedule 對齊。
- 去敏/行為/版型 NO 改動；驗證邏輯（哪欄報錯/白名單/分數）未動，僅錯誤容器建立方式 + 1 測。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex submitted、待回。
