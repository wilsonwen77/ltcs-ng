# D2 子批 evidence — intake CMS 等級 7→10 (Lane-F)

> 來源：評估模組 D2（控制中樞准）。獨立 commit、不混評估批、單獨 Codex 小審。

## 判定行（供控制中樞複核）
```
SUBBATCH=intake-cms-7to10 STATUS=Codex小審通過(待整合終驗) BUILD=pass TEST=244pass MUT=killed(drift綁backend/cmsCode映射/submit不丟) SCOPE=隔離(僅CMS_LEVELS+cmsCode+enums.cms;未改其他intake邏輯) REGRESSION=既有7級不破 DESENS=NO-change CODEX=通過(0C/0M/0m, b5y5s9tdx)
```

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/state/useIntakeForm.ts — CMS_LEVELS 7→10（補第1a/1b/1，順序對齊 backend：1a/1b/1/2..8）。
- src/api/intake.ts — cmsCode regex `第(\d+)級` → `^第(\d+[ab]?)級$`（支援 1a/1b；第1a→CMS-1a，避免靜默丟；format 轉換角色不變）。
- src/i18n/locales/zh-Hant.ts — enums.cms 補第1a級/第1b級/第1級（與 CMS_LEVELS 同步；Wave2-B 既有雙向 drift 測自動覆蓋 enums.cms↔CMS_LEVELS）。
- src/__tests__/intake.test.tsx — validForm 的 cmsLevel 由 CMS_LEVELS[2]（索引脆弱）改明確 '第4級'（與 enum 順序解耦）；+D2 describe（drift 綁 backend／cmsCode 10 級／回歸 7 級不破＋新 3 可選／submit 第1a→CMS-1a）。

## 不做（紀律）
- 不改其他 intake 邏輯；不碰評估批；無新增依賴；不順手重構。

## 證據（fresh）
- npm run build 通過（CMS_LEVELS union＋enums.cms 新 key 經 ParseKeys 型別驗證）。
- npm run test：244 passed（intake.test 擴充至 39；assessment/其他未改仍過＝無回歸）。
- npm run test:mutation-proof：通過。
- 任務綁定測試：
  - drift：CMS_LEVELS＝讀 backend assessment-codes.ts 的 10 顯示（同序；backend 變更即紅）。
  - 回歸：既有 7 級（第2–8）仍為合法成員、validateIntake 通過；新 3 級（1a/1b/1）可選且驗證通過。
  - cmsCode：第1a→CMS-1a、第1b→CMS-1b、第1→CMS-1、第4→CMS-4、第8→CMS-8；非「第N級」→undefined。
  - submit：cmsLevel 第1a級 → body.episodeOfCare.cmsLevel=CMS-1a（不被靜默丟）。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex 小審 submitted、待回。
- 🟠 intake /intake/case 後端是否接受 CMS-1a/1b＝Lane-B 契約相依（前端格式一致；整合期核對）。
- 🟠 CMS 顯示順序變更（1a/1b/1 置前）＝下拉顯示順序微調，無邏輯/契約影響。
