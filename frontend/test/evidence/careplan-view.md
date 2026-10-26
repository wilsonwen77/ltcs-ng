# 照顧計畫檢視頁 (B) evidence (Lane-F)

> 凍結範圍（控制中樞 QF-04）：a2＝本輪只做 (B) 檢視頁；(A) submit 對齊延後（等後端 careplan 原子交易端點，p0b 開中）。DC2/DC3=是。

## 判定行（供控制中樞複核）
```
MODULE=careplan-view(B) STATUS=以B收段落(控制中樞裁定;待整合期A+合併複跑) BUILD=pass TEST=256pass MOCKFIRST=yes(PROD fail-closed) DESENS=人員roster英碼+嚴格Practitioner解析;ASCII同名id=跨模組共用殘留(整合期A解) I18N=chrome外部化(錯誤文案不洩技術訊息) DESIGN=複用卡片/不加依賴 CODEX=R1(0C/1M/3m)→3MINOR已修;MAJOR裁B記台帳(不重送Codex、不改共用守衛)

## 控制中樞裁定（Major 處置）
- 裁 **B 本輪收**：careplan 檢視頁與 health/assessment 一致對待（同帶「ASCII 同名 id」殘留）；功能與其餘去敏皆正確，此點記台帳。不單方改共用 isOpaquePatientId（會牽動全部已驗收模組）。
- 🔴 **跨模組 id 契約殘留＝整合期 A 正解（控制中樞統一排）**：後端鎖 patient id＝UUID/伺服器鑄造 token（romanized 名不可能撞）→前端 isOpaquePatientId 收緊成該格式→全模組一次回歸重審。實際風險取決於後端現發 id 是否已為 token（控制中樞向後端確認 id 契約）。
- 本輪不重送 Codex（3 MINOR 已修、Major 政策裁定非程式再修）。

## Codex 大審 R1（0C/1M/3m，去敏YES）→ 處置
- MAJOR ASCII 真名穿透 opaque 守衛（isOpaquePatientId('Alice_Wang')===true）→ **跨模組共用 fhir.ts 限制、非 careplan 專屬、前端無法區分 romanized 名與合法 opaque id**；Codex 言「若後端 ID 為 UUID/伺服器鑄造 token 可降級」。動共用守衛影響已驗收 intake/assessment/health＝QF-03 隱私紅線 → **升報控制中樞裁示（後端 id 契約 vs 文件化殘留），本批不自行改共用守衛、不重送 Codex**。
- MINOR live 路徑未固定測 → 加 live 4-GET 承重測（credentials include+encoded+合併解析）。
- MINOR 錯誤文案未外部化（可洩 FHIR 500）→ 頁面一律 t('carePlanView.errGeneric')、原訊息僅 console。
- MINOR Practitioner 參照解析過寬（裸 id 也過）→ 嚴格 /^Practitioner\/(.+)$/；裸 id→—、團隊不渲染。測：裸 id 不當人員。
```

## DC1 查核結論
- backend transaction() 僅 /intake/case 內部用；通用 FhirController 只 POST /fhir/:resourceType；無根 POST /fhir(transaction)／careplan 交易端點 → 本輪前端無原子交易 → 裁 a2：只做 (B)，(A) submit 延後。

## 範圍（實際 targets，皆 Lane-F writer scope）
- src/api/carePlanView.ts（新）— fetchCarePlanView 讀 /fhir CarePlan/Goal/Task/CareTeam(4 GET)→toCarePlanView(分桶：plan title/status、goals、tasks text+owner→roster 英碼、team participant→roster 英碼+角色)；opaque 守衛+encode+零查詢；mock-first/PROD fail-closed。人員 Practitioner/<prac-id>→rosterAlias（名單外→—/不渲染）。
- src/data/carePlanViewMock.ts（新）— CarePlan+2 Goal+2 Task(owner=Practitioner/prac-*)+CareTeam(3 participants) FHIR shape。
- src/pages/CarePlanViewPage.tsx（新）— route /cases/:id/careplan-view；opaque 守衛/loading/err/空態/source pill；計畫/目標/活動(英碼)/團隊。
- src/App.tsx(路由)、src/pages/PatientDetailPage.tsx(入口鈕)、src/i18n/locales/zh-Hant.ts(+carePlanView.*、+cases.carePlanView)。
- src/__tests__/careplan.test.tsx（擴充，非新 sibling）— +toCarePlanView/去敏/fetch 守衛/頁面 共 ~10 測。

## 鐵規
- 🔴 去敏：opaque 守衛+encode+非 opaque 零查詢；人員一律 roster 英碼 alias、名單外 Task 指派顯—、CareTeam 名單外成員不渲染（不顯真名）。
- 對齊：讀真實 FHIR 資源(CarePlan/Goal/Task/CareTeam)；CarePlan.status 顯原碼為資料(不翻)；標題/目標/活動文字為資料。
- i18n：chrome 外部化、ParseKeys、en fallback。複用既有卡片/表格樣式、不複用 TrendChart、無新增依賴。
- (A) submit 本輪不做(台帳殘留待後端原子端點)。

## 證據（fresh）
- npm run build 通過；npm run test 254 passed（careplan.test 擴充；其餘未改仍過＝無回歸）；test:mutation-proof 通過。
- 任務綁定測試：toCarePlanView 解析 plan/goals/tasks(英碼 CG-7F3A/PT-4C08)/team(英碼+角色)；名單外 Practitioner→指派顯—、團隊不渲染；fetch 非 opaque 零查詢；頁面守衛/mock 渲染/en fallback/無真名。

## 殘留
- 🟡 作者自測≠非作者終驗：Codex 大審 submitted、待回；控制中樞整合期複跑。
- 🔴 (A) submit 對齊＝台帳殘留，待後端 careplan 原子交易端點（p0b 開中）後另批。
- 🟠 真資料待 backend；English 空殼；CarePlan.status 友善標籤可後續（現顯原碼）。
- 🔴 Gate#11 活體 on-hold。
