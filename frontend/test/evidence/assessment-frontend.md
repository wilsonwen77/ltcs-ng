# 評估（Assessment）前端模組 evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / lane: Lane-F frontend
> 凍結範圍（控制中樞 QF-04）：D1=(A)submit對齊+(B)結果頁、不做36量表、不送disability；D2=CMS 碼鏡像+drift(intake enum 7→10 另子批)；D3=disability 不送；D4=複用健康報告元件。

## 判定行（供控制中樞複核）
```
MODULE=assessment-frontend STATUS=大審通過(待整合終驗) BUILD=pass TEST=240pass MUT=killed(opaque/CMS碼/drift/未知碼/台北日期) MOCKFIRST=yes(PROD fail-closed) DESENS=NO-break(opaque守衛+encode+零查詢+無真名+未知CMS碼不收) I18N=chrome外部化+ParseKeys+en fallback DESIGN=複用TrendChart/不加依賴 CODEX=R1退修(0C/2M/1m)→R2通過(0C/0M/0m, bt4iyt5bg)

## Codex 大審 R1（0C/2M/1m，去敏NO）→ 處置
- M assessmentResults.ts:47 CMS 只讀第一 coding＋未知碼原樣顯示(假成功)→ 改搜全 coding、只接受 10 已知碼、未知碼不收(fail-closed)。測：CMSLevel-cafebabe→cms 空；多 coding 已知非首位仍採用。
- M assessment.ts:21 toISOString() UTC 凌晨跨日→ 改 Intl en-CA timeZone Asia/Taipei 臨床日期。測：setSystemTime 2026-10-25T20:00Z(=台北 10-26 04:00)→ effectiveDateTime=2026-10-26。
- m drift 測硬編(backend 變更不紅)→ 改讀 backend assessment-codes.ts regex 擷取 10 碼比對(backend SSOT 變更即紅)。
```

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/data/assessmentCodes.ts（新）— CMS 10 碼鏡像(SSOT=backend assessment-codes.ts)+ASSESSMENT_SYSTEM/BARTHEL_CODE/CMS_CODE/CMS_LEVEL_SYSTEM+cmsLevelCode/Display(未知→null)。
- src/api/assessment.ts（改）— (A) submitAssessment 對齊 **POST /fhir/Observation**（Barthel=valueQuantity 0–100 'score'；CMS=valueCodeableConcept CMSLevel 碼）；不送 disability(D3)；caseId/回應 id opaque 守衛；每資源獨立 Idempotency-Key；fail-closed；CMS 碼查不到→拋(不捏造)。
- src/api/assessmentResults.ts（新）— (B) fetchAssessmentResults 讀 /fhir/Observation→toResults：Barthel→TrendSeries(複用 healthReport.toSeries)、CMS→等級歷史(碼→顯示)；opaque 守衛+encode+零查詢；mock-first/PROD fail-closed。
- src/data/assessmentResultsMock.ts（新）— barthel 跨期+cms 等級史 mock(FHIR shape)。
- src/pages/AssessmentResultsPage.tsx（新）— route /cases/:id/assessment-results；opaque 守衛/loading/err/空態/source pill；巴氏趨勢(TrendChart)+CMS 等級表。
- src/App.tsx(路由)、src/pages/PatientDetailPage.tsx(入口鈕)、src/i18n/locales/zh-Hant.ts(+assessmentResults.*、+cases.assessmentResults)。
- src/__tests__/assessment.test.tsx（擴充，非新 sibling 檔）— +CMS drift/toResults/fetch 守衛/結果頁 共 12 測。

## 鐵規
- 🔴 去敏：opaque 守衛+encodeURIComponent+非 opaque 零查詢；頁面無真名；CMS 碼查不到不捏造(fail-closed)。
- 對齊：submit 建 FHIR Observation 到 /fhir/Observation（非舊 /assessment）；CMS 用 SSOT CMSLevel 碼（非 'CMS-4'）；barthel valueQuantity 0–100。
- i18n：chrome 外部化、ParseKeys、en fallback；臨床值/碼(CMS display)為資料不翻。
- 複用 healthReport TrendChart/toSeries(D4)、無新增依賴；每點自身範圍、同碼不同單位不混比(barthel 單一單位)。
- disability 不送(D3，台帳殘留待後端補碼)。

## 證據（fresh）
- npm run build 通過；npm run test 237 passed（assessment.test 擴充至 45；其餘未改仍過）；test:mutation-proof 通過。
- 任務綁定測試：CMS 10 碼逐字鏡像 drift、cmsLevelCode/Display 來回+未知 null；submit 建 2 筆 Observation(barthel valueQuantity 100 + cms valueCodeableConcept CMSLevel-4b229d07)、不送 disability、Idempotency-Key :barthel/:cms；toResults barthel 3 點升冪+cms 2 筆碼→顯示；fetch 非 opaque 零查詢；結果頁守衛/mock 渲染/en fallback。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex 大審 submitted、待回；控制中樞整合期複跑。
- 🟠 **intake CMS_LEVELS 7→10（補第1a/1b/1）＝D2 獨立子批**，本模組未動（未混批）；待本模組收斂後另開小批單審。
- 🟠 disability 後端無碼 → 不送（台帳殘留，待後端補碼）。
- 🟠 真資料待 backend；English 空殼；ASCII 同名 id=後端發碼契約責任。
- 🔴 Gate#11 活體 on-hold。
