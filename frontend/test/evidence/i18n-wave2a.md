# i18n Wave 2 — Batch 2-A evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / projectId: ltcs-ng / lane: Lane-F frontend
> batch: 2-A（個案清單/詳情純顯示頁遷移）

## 判定行（供控制中樞複核）
```
BATCH=2-A STATUS=非作者複審通過(待整合終驗) BUILD=pass TEST=188pass MUT=killed(fallbackLng→en 抓 raw key 洩漏) DESENS=NO-break LAYOUT=NO-change CODEX=通過(0C/0M/0m, bvmx2k3a9)
```

## Codex Batch 2-A 第 1 輪（非作者複審）
- VERDICT：通過（CRITICAL/MAJOR/MINOR 皆 none）。是否行為/版型改動：NO；是否破壞去敏：NO。
- 獨立複跑：npm test 188/188、build exit 0；手動 fallbackLng→en → Wave2-A 測轉紅、還原轉綠；cases.obsEmpty 故意拼錯 → TS2345 擋下；五個插值輸出正確無 {{}}/raw key（個案清單 · 居家服務、陳○○，第4級，服務中、80 歲、床 A-01、最近評估 2026-10-24）；test-setup+i18n 隨機序 16/16；變異均 SHA-256 確認還原。
- Codex 殘留：目錄無 Git metadata，無法用 pre-image 獨立證「遷移前後逐字相同」（現況與既有斷言/指定輸出一致）。整合期一併終驗。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/pages/PatientListPage.tsx — 清單標題/來源 pill/搜尋 label+placeholder/空清單/卡片 aria/性別/年齡/床 → t()
- src/pages/PatientDetailPage.tsx — 返回+評估+計畫+排班 按鈕/aria、header、基本資料欄位標籤×10、病史/Observation 標題與空狀態 → t()
- src/App.tsx — RequireAuth「載入中…」→ t('common.loading')
- src/i18n/locales/zh-Hant.ts — 新增 common.genderFemale/genderMale/dash + cases.*（含插值 listTitleWithSub/cardAria/ageUnit/bedPrefix/recentAssessment、fields.*）
- src/__tests__/case-nav.test.tsx — +Wave2-A 任務綁定測試（切 en→仍中文、無 raw cases.* key 洩漏、無殘留 {{}}）
- vitest.config.ts + src/test-setup.ts(新) — 全域初始化 i18n 單例

## 去敏（鐵規）
- NO 破壞：i18n 只抽 UI 靜態文案；displayName(遮罩)、個案資料值(cmsLevel/statusLabel/disabilityDegree 等)、opaque id 守衛、真名不進 URL 的 Navigate 導回 — 皆未改、未納入 i18n 資源。
- PatientListPage filter 與 cardAria 插值仍只用遮罩後 displayName。
- PatientDetailPage 非 opaque(真名) id → Navigate 導回、不呼叫 getCase — 守衛不動（case-nav 測仍過）。

## 行為/版型
- 無業務流程改動；無版型改動（純文案外部化，中文顯示逐字等價）。

## 證據（fresh）
- `npm run build`：通過（tsc --noEmit 乾淨；新 cases.* key 經 i18next ParseKeys 型別驗證，拼錯會編譯期報錯）。
- `npm run test`：188 passed（case-nav 4→5）。
- 任務綁定變異擊殺：index.ts `fallbackLng: zh-Hant → 'en'`（回退指向空殼）→ case-nav Wave2-A 測轉紅（畫面出現 raw `cases.searchPlaceholder` 等 key）；還原後 188 綠。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex Batch 2-A 複審 submitted(bvmx2k3a9)、待回。
- 🟠 2-B~2-E（Intake/Assessment/CarePlan/Schedule）未遷移（待控制中樞 A/B 深度裁示後續開）。
- 🟠 表單 hook 中文 enum 值為 backend wire 值＋驗證白名單＋cmsCode 映射來源 → 只能譯顯示 label、wire 值不動（已回報、待裁）。
- 🔴 Gate#11 活體整合 on-hold 等 backend/bff 窗口（照令不動）。
