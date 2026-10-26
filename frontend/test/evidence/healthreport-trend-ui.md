# 健康報告趨勢圖 UI — 模組 evidence (Lane-F)

> taskId: ltcs-ng-program-continuous-20261023 / lane: Lane-F frontend
> 新政策：中途自測不叫 Codex、模組完成一次大審。

## 判定行（供控制中樞複核）
```
MODULE=healthreport-trend-ui STATUS=大審通過(待整合終驗) BUILD=pass TEST=228pass MOCKFIRST=yes(PROD fail-closed) DESENS=NO-break(API opaque守衛+encode+零查詢;ASCII同名=backend契約殘留) I18N=chrome外部化+ParseKeys+en fallback+AST守衛(禁TemplateExpr當key) DESIGN=SVG自繪不加依賴 CODEX=R1退修(5M3m)→R2退修(3M3m)→R3通過(0C/0M/0m, bqdty03kd)

## Codex 大審 R2（0C/3M/3m，去敏NO）→ 處置
- M 歷史點套最新參考範圍(誤判)→ inRange 改「每點用自身 referenceRange」判定；序列層 low/high 僅供範圍帶顯示。測：早期寬範圍 in、晚期窄範圍 out（擊殺套最新 bug）。
- M AST 守衛允許 TemplateExpression→`t(`${display}`)` 可繞過→ 收緊為僅 StringLiteral/NoSubstitutionTemplateLiteral（禁 TemplateExpression）。
- M band 退化測假綠(clamp 掩蓋)→ 改嚴格 h>0 且 h<plotH；舊域 bug 會夾成 h=0→轉紅。
- m effectiveTiming 未守→ M3 測補 Timing.event[0] 條目（四型齊）。
- m 非 opaque 未斷言零查詢→ 補 fetch spy 斷言 not called。
- m 頁面 aria id 可能碰撞→ 改以索引 hr-sec-${i}。
```

## Codex 大審 R1（0C/5M/3m，去敏YES）→ 處置
- M1 去敏/URL：fetchHealthReport 未自驗/編碼 id（/../、? 可進 URL；非 opaque 放行）→ 加 `isOpaquePatientId` 守衛(非 opaque 拋錯 fail-closed)＋`encodeURIComponent`。測：王大明/a/b/a?x/.. 皆 rejects。殘留：ASCII 同名(Alice_Wang)與 opaque 格式不可分＝backend 契約責任(跨批既有、已記)。
- M2 單邊範圍帶錯繪(y=-688)：y 值域未同時納雙界→單邊界時 band 出圖→改「值+雙界」計算值域＋band 夾在 [PAD.top, PAD.top+plotH]。測：low-only/high-only band y>=0 且 y+h<=240。
- M3 FHIR 時間：只讀 effectiveDateTime、字串排序→改 readEffective 讀 dateTime|instant|Period.start|Timing.event[0]＋toSeries 以 Date.parse 時間升冪。測：instant/period 亂序→升冪。
- M4 混合單位誤比：同 LOINC 不同 UCUM 合併、混用單位→改分組鍵 `code|unit`（不同單位＝不同序列）。測：mg/dL 與 mmol/L 分兩序列各自判定。
- M5 測試假綠：補 NO_FALLBACK=true fail-closed 測(vi.doMock config)＋臨床 display/unit 不得當 t() key 的 AST 守衛測。
- m1 載入/錯誤顯 mock pill 誤導→pill 只在 !loading&&!err 顯示。
- m2 delta 固定警示/成功色不適臨床→移除 delta 語意色(改中性)；臨床判讀由 in/out 範圍旗標承擔。
- m3 `—` placeholder 未 i18n→改 t('common.dash')。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/api/healthReport.ts（新）— 型別(Quantity/ReferenceRange/DiagnosticObservation/TrendPoint/TrendSeries)＋toSeries 分組排序/在範圍＋fetchHealthReport(mock-first/PROD fail-closed/credentials cookie)＋fromBundle 容錯映射。
- src/data/healthReportMock.ts（新）— 3 檢項跨期 mock（空腹血糖 1558-6/收縮壓 8480-6/體重 29463-7），對齊 LtcsDiagnosticObservation（valueQuantity+UCUM+referenceRange+effectiveDateTime）。
- src/components/health/TrendChart.tsx（新）— 內嵌 SVG：參考範圍帶＋折線＋超範圍點標色＋軸標；a11y role=img+aria-label＋visually-hidden 資料表。
- src/components/health/ComparisonTable.tsx（新）— 跨期比對：基期/最新/變化(箭頭)/參考範圍/在超範圍旗標。
- src/pages/HealthReportPage.tsx（新）— route /cases/:id/health；opaque 守衛(Navigate 導回)＋loading/err(fail-closed)/空態＋source pill＋比對表＋各檢項趨勢圖。
- src/App.tsx — 加 /cases/:id/health 路由。
- src/pages/PatientDetailPage.tsx — 加「健康報告」入口鈕。
- src/i18n/locales/zh-Hant.ts — +healthReport.*（chrome；含插值 chartAria/tableCaption）、+cases.healthReport。
- src/styles.css — 趨勢圖/比對表樣式（沿用主題 tokens；trend-band=--ok 透明、out=--danger）。
- src/__tests__/health-report.test.tsx（新）— 10 測。

## 對齊 G 的 profile
- 讀 packages/fhir-ig/evidence/healthreport-diag-model.md：LtcsDiagnosticObservation = status/code(1..1 LOINC)/subject→Patient/effective[x]/value[x]=Quantity(system=UCUM)/referenceRange。mock 與型別照此；fromBundle 讀 valueQuantity/code.coding[0]/effectiveDateTime/referenceRange[0]，缺值條目跳過（容錯）。
- backend 好接真資料：只需在 fetchHealthReport try 內把 bundle→DiagnosticObservation[]（fromBundle 已備）再 toSeries。

## 鐵規
- 🔴 去敏分層：患者 id opaque 守衛（非 opaque→Navigate 導回，不以真名查詢/回顯）；導頁 encodeURIComponent；頁面不渲染真名（mock 無名）。臨床值/單位/LOINC display 為資料、不進 i18n（同 statusLabel 慣例）。
- PROD fail-closed：api NO_FALLBACK 時失敗拋錯、不退 mock；頁面顯示錯誤、不假資料。
- i18n：chrome 全外部化、ParseKeys 型別檢查、en 空殼 fallback zh-Hant。
- 無新增依賴（SVG 自繪）。

## 證據（fresh）
- npm run build：通過（tsc 乾淨）。
- npm run test：215 passed（+10 health-report；其餘 10 檔未改仍過＝無回歸）。
- npm run test:mutation-proof：通過。
- 任務綁定測試：toSeries 分組/排序/inRange(血糖 96,105,118,101,94 vs 70–99 → [true,false,false,false,true]；體重無範圍→null)；TrendChart 範圍帶/3超範圍點/5列資料表；ComparisonTable 96→94 下降/在範圍；Page opaque 守衛導回/mock 渲染3圖/en fallback 無 raw key/無真名。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex 大審 submitted、待回；控制中樞整合期複跑。
- 🟠 真資料待 backend DiagnosticObservation 端點（fromBundle 已備、僅待接線）。
- 🟠 English 文案空殼（刻意，待後期填譯）。
- 🔴 Gate#11 活體整合 on-hold（照令不動）。
