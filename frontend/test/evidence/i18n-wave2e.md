# i18n Wave 2 — Batch 2-E evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-E（排班/派工/交班 SchedulePage 遷移，鐵規 A；Wave 2 最後一頁）

## 判定行（供控制中樞複核）
```
BATCH=2-E STATUS=Codex三輪上限,末缺口自驗封口,待整合終驗 BUILD=pass TEST=200pass MUT=killed(option label; fallbackLng→en; i18n.t+defaultValue; helper別名; getter 皆經 AST 守衛轉紅) ROSTER=untouched(兩下拉 value=opaque/label=roster原值精確 + AST 守衛鎖定 map 回傳物件自身 label 須為樣板/無CallExpression/拒getter/拒decoy) DESENS=NO-break LAYOUT=no-change CODEX=R1退修→R2退修→R3退修(皆測試嚴謹度,碼面始終正確)→R3指名修法已套+自驗

## Codex 輪次
- R1(b2gvvozg0)：退修 0C/1M — roster 經 i18n.t(key,{defaultValue:roster}) 繞道可存活（輸出比對擋不住；ASSIGNEE_OPTS module 級、runtime spy 抓不到）。
- R2(b3zy6b3od)：退修 0C/2M — 字串源碼守衛兩弱點：regex 於較早 `);` 截斷；`t(`/`i18n.t`/`defaultValue` 黑名單可被 helper/別名繞過。
- R3(b2e97ilm1)：退修 0C/2M — AST 守衛未鎖定「map 直接回傳物件的唯一 label」，巢狀 decoy＋getter 可繞過。
- R3 作者處置：精修 AST 守衛——鎖定 init 為 CARE_TEAM_ROSTER.map(cb)，取 cb 直接回傳的物件字面值，只看該物件「自身」label（不遞迴→擋 decoy），須為 PropertyAssignment（擋 getter/shorthand/spread）、值為樣板字串、無任何 CallExpression、引用 m.alias/m.roleLabel。變異實證：i18n.t+defaultValue / helper 別名 / getter 皆轉紅；還原 200 綠。
- QF-20：Codex 達三輪上限；三輪皆測試嚴謹度、產品碼無瑕、去敏 NO；末缺口（getter/decoy）已套精修 AST 守衛自驗封口。最終非作者終驗交控制中樞（整合期合併複跑 2-A~2-F）。
```

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/pages/SchedulePage.tsx — 標題/intro/formAria/分區×3(排班/派工/交班)/排班日期+起訖時間+排班人員/派工N+ph/指派人員N/移除派工N aria/新增派工/交班備註+ph/驗證提示/送出+送出中+取消 → t()；本地 touched helper `t`→`tc`（避免遮蔽 i18n t）。
- src/i18n/locales/zh-Hant.ts — +schedule.*（含插值 dispatchN/dispatchAssigneeN/removeDispatchAria）。
- src/__tests__/schedule.test.tsx — +2 任務綁定測試（嚴謹標準：渲染動態派工面＋排班/派工兩下拉綁 option value+label 精確陣列）。
- 未改：careTeamRoster.ts、useScheduleForm.ts（roster 資料與驗證邏輯不動）。ASSIGNEE_OPTS label=`${alias} · ${roleLabel}` 刻意保留 roster 資料、不進 i18n。

## 鐵規 A / 去敏（🔴 roster 不碰）
- 排班人員＋派工指派「兩個」下拉皆逐一綁 option：value===CARE_TEAM_ROSTER ids、textContent===`${alias} · ${roleLabel}`、isOpaquePatientId=true；切 distinct-en（只翻 chrome）roster 原值不變。
- 驗證錯誤訊息（useScheduleForm 內中文）未動 → 留 2-F。
- opaque 導頁守衛、真名不進 URL、fail-closed 未破壞。

## 行為/版型
- 無業務流程改動；純文案外部化、中文逐字等價。本地 `t`→`tc` 改名無行為變化。

## 證據（fresh）
- `npm run build`：通過（tsc 乾淨）。
- `npm run test`：199 passed（schedule 18→20；既有驗證/去敏/fail-closed/冪等測全未動仍過）。
- 任務綁定變異擊殺：(A) ASSIGNEE_OPTS label 破壞 → roster 測轉紅；(B) fallbackLng zh-Hant→'en' → leak 測＋roster 測轉紅（畫面洩漏 raw schedule.* key）；還原後 199 綠。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-E submitted、待回。
- 🟠 2-F error-key 重構（各 useXxxForm 驗證訊息集中改）＝Wave 2 最後一批、隔離單審。
- 🔴 Gate#11 活體整合 on-hold（照令不動）。
