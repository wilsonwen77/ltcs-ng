# i18n Wave 2 — Batch 2-D evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-D（照護計畫 CarePlanPage 遷移，鐵規 A）

## 判定行（供控制中樞複核）
```
BATCH=2-D STATUS=Codex三輪上限,末缺口自驗封口,待整合終驗 BUILD=pass TEST=197pass MUT=killed(fallbackLng→en leak; 指派option label; 團隊span; span hidden 皆轉紅) ROSTER=untouched(英碼別名/角色不進i18n; 指派+團隊 value/label/aria 精確+非hidden可見性) DESENS=NO-break LAYOUT=no-change CODEX=R1退修→R2退修→R3退修(皆測試嚴謹度,碼面始終正確)→R3指名修法已套+自驗
```

## Codex 輪次（三輪皆「產品碼正確、僅測試嚴謹度」）
- R1(b3h0qgv8n)：0C/2M — roster 斷言未綁指派 option；leak 測未渲染動態 task/remove 面。
- R2(baoj4evcm)：0C/1M — 團隊 checkbox 斷言未 scope 到 fieldset（被指派下拉同字串混過）、aria 無精確斷言。
- R3(b3r9pvp6m)：0C/1M — 團隊可見文字用 toBeTruthy 只證節點存在、未證可見（span hidden 變異存活）。
- R3 指名修法已套：roleText.closest('[hidden]')===null（無 jest-dom，用等效非 hidden 可見性斷言）。自驗：span 加 hidden → 測轉紅；還原 197 綠。另自驗指派 option label 破壞、團隊 span 破壞、fallbackLng→en 皆轉紅。
- QF-20：Codex 複審達三輪上限；三輪皆測試嚴謹度、產品碼無瑕；末缺口已自驗封口。最終非作者終驗交控制中樞（整合期）。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/pages/CarePlanPage.tsx — 標題/intro/formAria/分區×4/計畫標題+ph/目標 label(目標N)+ph/移除+aria/新增目標/活動 label(活動N)+ph/指派人員N+ph/移除活動+aria/團隊 legend/驗證提示/送出+送出中+取消/goalsError 頁面 fallback → t()。
- src/i18n/locales/zh-Hant.ts — +careplan.*（含插值 goalN/taskN/assigneeN/removeGoalAria/removeTaskAria）。
- src/__tests__/careplan.test.tsx — +2 任務綁定測試。

## 鐵規 A / 去敏（🔴 roster 不碰）
- ASSIGNEE_OPTS 的 label=`${m.alias} · ${m.roleLabel}`（roster 資料）**不進 i18n、不改**；value=m.id(opaque)。
- 團隊 checkbox 的 `${m.alias} · ${m.roleLabel}` 與 aria 維持 roster 原值。
- 任務綁定實證：distinct-en（只翻 chrome）下，roster 英碼別名/角色「原樣」顯示、指派 option value===CARE_TEAM_ROSTER ids 且皆 isOpaquePatientId=true。
- 驗證錯誤訊息（hook 內中文）未動 → 留 2-F error-key 隔離單審。
- opaque 導頁守衛、真名不進 URL、fail-closed 未因改動破壞。

## 行為/版型
- 無業務流程改動；純文案外部化、中文逐字等價。tasks 迴圈變數 t→tk 改名（避免遮蔽 useTranslation 的 t），行為不變。

## 證據（fresh）
- `npm run build`：通過（tsc 乾淨）。
- `npm run test`：197 passed（careplan 23→25；既有驗證/去敏 roster/opaque/fail-closed/冪等測全未動仍過）。
- 任務綁定變異擊殺：index.ts `fallbackLng: zh-Hant → 'en'` → 2-D leak 測＋roster 測轉紅（畫面洩漏 raw careplan.* key）；還原後 197 綠。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-D submitted、待回。
- 🟠 2-E(SchedulePage) 未遷移；2-F error-key 重構隔離最後單審。
- 🔴 Gate#11 活體整合 on-hold（照令不動）。
