# LTCS-NG 規格工作基準（Working Baseline v2.4 — 未凍結，退修中）

> 🔒 **鎖定位置（本案規格表）**：`D:\life\ltcs-ng\SPEC-BASELINE.md`
> 🔒 **進度表鎖定位置**：`D:\life\ltcs-ng\docs\PROGRESS.md`
> 📌 **紀律：每輪有規格/決策變動即更新本檔並記 supersededBy**（Wilson 2026-10-22 指示）
> 記錄時間：2026-10-22 09:49 台北 ｜ Wilson 指示「紀錄目前版本的規格書作為依據」
> ⚠️ **狀態：v2.1 的第二輪退修結論仍保留作歷史；v2.2 已吸收現行多租戶與藥品邊界，但整份規格仍未凍結，不得據此宣稱全面遷移完成。**
> 故本檔為**聯合開發(PoC)的依據**，非凍結規格。任何子代理施工前必讀；規格變更須更新版次並記 supersededBy。
> `supersededBy`：v2.1 的藥品／OCR 邊界與多租戶授權決策由 v2.2（2026-10-27）取代；關鍵決策 #5「證照三類」由 v2.3 的「官方4類」再由 **v2.4（2026-11-01）的「人員六類」**取代（L0070045 民國115/3/17）；其他未變更條款沿用。

## v2.2 藥品子系統緊急收斂（2026-10-27）
- 健保碼指公開的**健保藥品品項代碼**，不是病人的健保卡號或身分資料。
- FHIR 唯一命名空間固定為 `https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode`；前後端／ETL 未一致前不得跨層寫入。
- 前端 mock／fixture 健保碼不得產生正式 FHIR Coding；正式資料只從受保護的本機藥品主檔 API 取得。
- 藥袋／處方箋原圖不上雲；本機 OCR 並去除姓名、病人編號、身分證字號及其他可識別欄位後，只有通過檢核的最小化純文字才可送 Gemini；守衛未完成前維持 blocked。
- `MedicationStatement`＝在用／用藥史，`MedicationRequest`＝醫囑／處方，`MedicationAdministration`＝實際給藥紀錄，不得混稱完成。

## v2.3 變動（2026-10-28；supersededBy v2.2 的相關條款）
- **開藥分兩層**（research/MEDICATION-ORDERING-LTC）：**Tier1 用藥護理**＝護理人員/藥師開指示藥/常備藥（非醫師處方箋；已建後端+前端，`MedicationRequest` 帶 careType=nursing/pharmacist-care）；**Tier2 醫師 HCA 醫事卡簽章處方**＝保留功能，需電子簽核（FHIR Provenance/Signature+醫事憑證），屬 **L 級紅線**，未做。目前無診所系統介接。
- **臨床電子簽核目前未開發**：程式中「簽章」僅 JWT 認證＋租戶 provenance，非醫師處方電子簽章。
- **機構人員（personnel）**：本條的四類僅保留為 v2.3 歷史版本；現行分類以 v2.4 的**六類**為準（見下方 v2.4）。**照管師＝照顧管理人員＝外部參照**（長照管理中心派案，非機構內部員工）；已建機構內部員工後端模組。
- **給付金流（申報/請款）**為**獨立 L 級模組（紅線）**：機構側做服務記錄申報→支審上傳→長照支付 FeeAPI 核銷（服務碼六層+Claim+不可變台帳+單一送件者）；照管師為核定派案方。尚未動工，待 Wilson。
- **整合退修 5 項全數收斂**（Codex 整合審）：#1 受控碼表預設 deny、#2 OCR 完整性 fail-closed、#4 loader 樂觀鎖、#5 最小權限皆修復；#3 ValueSet 載入器補齊（dormant）並**隔離 HAPI 實證端到端通過**（CodeSystem 45,217+2 ValueSet 載入、非 admin 寫被擋 403）。**實際載入現行 HAPI＝切碼表紅線，待 Wilson 授權**（需正式憑證+換映像+QF_LIVE_OK）。

## v2.4 變動（2026-11-01；政府規劃缺口彙整，supersededBy v2.3 相關條款）
> 依據：`docs/research/GOV-PLANNING-GAP-RESEARCH-20261101.md`（4 條平行研究子代理，含官方來源＋生效日鎖定）。全屬政府法定要求，對齊北極星「機構端好用便利真實服務」。**所有生效日必須帶 `effectiveFrom`/`effectiveTo`、以服務發生日選版本**（114/9/1、115/1/1、115/3/17、115/7/1 四切點）。

- **人員六類（現行）**：長照人員辦法 L0070045 民國115/3/17 修正＝**六類**（照顧服務／居家服務督導／專業服務／照顧管理／社區整合型個管／公告類）。現行 `personnel.contract.ts` 已不應再被解讀為四類規格；若程式仍只保留四類，視為待補正缺口。缺口：補 `community-integrated-case-management`＋`announced-other`（第6類設計為**動態 `pending-official-code`，禁寫死**）；Practitioner 加 `employmentRelation: internal|external-reference`（1–3 內部、4 外部、5 預設外部可覆寫、6 未定）；資格生命週期欄位（認證6年效期／繼續教育每6年≥120點／登錄一處為限／更新前6個月窗口）＝**非紅線記錄骨架**。🟠 附件一細格、Level II/III 對應、第6類公告清單＝待官方正本（Wilson）。
- **四包錢計價引擎（charge-item 現僅草稿）**：給付辦法 L0070059。四包→碼：①照顧專業 B(BA/BB/BD)+C(CA-CD)②交通 DA③輔具無障礙 E+F④喘息 GA；附 AA 免部分負擔不扣額。**陷阱：BD03 社區交通(第1包)≠DA(第2包)，四包不得流用。** 🟡 可先備資料模型（四包額度帳/論件扣額/戶別自付16%·5%·0%/外籍看護30%且限非BA/互斥接續/effectiveFrom-To）；🔴 **所有碼表單價、CMS2-8月額度(10,020~36,180)、交通分區價、喘息年度上限(32,340/48,510)、輔具額度(4萬/6萬二擇一)、原民離島價差、部分負擔比率＝紅線，禁自估、須官方附表正本＋Wilson**。
- **長照3.0 新制（2026 三階段）**：intake 可做（放寬參數化）＝年輕型失智刪50歲限、PAC 取消年齡、外籍看護家庭可用社區式；🔴 給付數字紅線＝住宿補助月1.5萬/年18萬·按月認列·取消排富·追溯2026/1/1、交通115元、智慧輔具租賃每3年6萬(2026/7)、論人計酬(1醫:80住民，2026支付標準未公告)、夜間照顧床位。
- **政府申報介接（Batch 7，🔴 全紅線）**：照管平台＋支審系統；流程＝上傳→電腦檢核(退件碼)→自我修正重送→縣市審核→核撥對帳；安全原則＝完整性/來源辨識/不可重複/不可否認。🔴 **支審 API 規格現查到最新 v2.2.1(2024-05)，驗證截止已過、2026 新制上路極可能已改版——正式開發前務必抓衛福部/1966 現行版次，禁假設 2.2.1 為終版。** 平行資料交換＝TW LTC FHIR IG STU 1.0.0（非正式出版，鎖已發布版）。
- **機構評鑑結構（Batch 9）**：四大項＝①經營管理效能②專業照護品質③安全環境設備(**居家式得免**)④個案權益保障；滿分100合格70；**多服務類型分別計分、任一<70整機構不合格**。自評表/題項/證據包結構＝非紅線記錄骨架可做；🟠 官方各大項配分數字須鎖官方基準正本。
- **機構服務類型三分（新資料軸，非紅線高優先）**：**居家式／社區式／住宿式／綜合式＝獨立 enum**，牽動評鑑計分、適用給付碼、人員配置、額度扣抵；綜合式＝同機構≥2類型須分別計分。
- **喘息/輔具/照顧者三模組**：喘息(GA03-09)、輔具(傳統4萬/智慧6萬二擇一·3年週期狀態機)、照顧者(**RelatedPerson 綁個案**＋八大支持服務)＝記錄骨架可做；GA碼給付額/輔具額度/二擇一扣抵＝紅線。

## v2.5 變動（2026-11-02；功能域收斂與批次交付）

- 原始採樣站的 238 個登入後模組改作 **parity 追蹤基線**，不得直接當成 238 個獨立交付單位。
- 施工與驗收單位改為「功能域」；依 `docs/FUNCTIONAL-DOMAIN-ROADMAP.md` 分波次，每個功能域必須有 scope、non-goals、owner、manifest、整合測試與交付 commit。
- 第一波五模組（Medication、菜單、倉儲、照顧者支持、輔具登記）先完成正式 deployment closure；未閉合前不得切換到下一波正式交付。
- 後續先施工非紅線功能域；金流、申報、薪資、政府上傳、生命安全與法定通報維持獨立 L 級紅線，不得以一般測試或 mock 資料宣稱完成。
- 「頁面存在、單一 API 通過或單元測試通過」只能標示 partial evidence，不得升格為完整功能域完成。
- 此 v2.5 只改變交付切分與紀錄方法，不放寬既有 FHIR、隱私、租戶隔離、健保碼與 OCR 紅線。

## 🔴 Codex 第二輪（v2.1）結論（收據 `scratchpad/codex_review2_out.txt`）
第一輪：已修5/部分6/未修0。新發現 **Critical 2 + Major 6**：
- **C-01**：多租戶隔離不能靠「Organization compartment + token.tenant」解 IDOR（R4 無 Organization compartment、SMART tenant 只是 launch context）→ 須**伺服器端逐物件授權**，每個 read/search/chained/_include/history/Bundle/export 都要擋。
- **C-02**：Subscription 不能單獨承擔「期限/生命安全」告警（時間流逝不觸發、刪除/不再符合不通知）→ 須 **durable scheduler + outbox + retry/DLQ + 補掃 + 告警升級**。
- M-01 非臨床 custom resource 非可互通、非施工契約（薪資/庫存商業規則 validator 不保證）；M-02 SMART fail-closed 只 client 端、缺 resource-server 決策矩陣；M-03 eMAR 非閉環；M-04 家屬 App 缺代理授權模型；M-05「企業級」只是元件表(缺 SLO/RTO/RPO/BCP)；M-06 外國案例/工期數字【未證實】勿當選型證據。

## P0 PoC 驗收（Codex 三必補，本次聯合開發目標）
1. **凍結 conformance 基線**：鎖 `R4.0.1 + tw.gov.mohw.twcore#1.0.0 + tw.iii.ltc#1.1.0 + SDC/Extensions` 版本與 hash；每型決定 標準Resource/Basic/custom；出 CapabilityStatement + SearchParameter + 遷移契約。
2. **雙租戶越權攻防（故意違規被擋）**：建 A/B 兩租戶＋家屬/照服員/主管/系統帳號；對 read/search/chained/_include/history/Bundle/export/custom-op 做互換 ID 測試，**任一跨租戶可見即 FAIL**。（＝QF 的故意違規被擋實證）
3. **可靠性骨幹**：durable scheduler＋outbox＋retry/DLQ＋reconciliation；驗 Subscription 漏訊補回、申報逾時重送、重複掃藥防重、事件期限、分析副本延遲、災難還原。

## 權威規格文件（凍結於此版本）
| 文件 | 版次 | 路徑 | 角色 |
|---|---|---|---|
| 規範文件 | **v2.1** | `D:\life\LTCS-inventory\10_規範文件_FHIR對齊.md` | 架構/資料模型↔FHIR/代碼/合規/資安/企業架構/UI |
| 系統規劃書 | **v2.1** | `D:\life\LTCS-inventory\11_系統規劃書_FHIR-first.md` | 願景/架構/模組/路線圖/技術選型 |
| 大辯論最佳方案 | v1 | `…\08_大辯論與最佳方案.md` | 三階段/Top10/紅線 |
| Codex 審查與討論 | v1 | `…\09_Codex審查與雙AI討論.md` | 第一輪退修＋採納（技術修正已入 v2.1） |
| 研究 1/2/4 | — | `…\parsed\research1/2/4_*.md` | 法規/國際/真實外國結構 |
| 現況盤點 | — | `…\01–07`、`parsed\*` | 238 模組/field_spec/endpoint/code_tables |

## 關鍵決策（凍結）
1. **全面 FHIR-native** 作 canonical（Wilson 拍板，覆蓋雙 AI 混合式建議；接受 +30~50% 工期）。
2. 綁 **TW LTC IG**（`tw.iii.ltc` + `tw.gov.mohw.twcore`, R4.0.1）；非臨床資料以 custom resource/Basic+自家 StructureDefinition。
3. **企業級**：Organization 階層、HAPI partition／compartment 與 `token.tenant` 只作輸入條件；真正授權必須由伺服器逐物件、逐 Bundle entry 驗證，涵蓋 read/search/chained/_include/history/export，任何無法證明歸屬的資料 fail-closed。另採讀寫／分析分離、事件驅動（Subscription→Flag）。
4. **資安**：SMART on FHIR v2 scope + fail-closed、break-glass、Argon2id+MFA、對齊 ISO27001/SOC2。
5. **人員分類現行採六類**（依 v2.4／L0070045）；「證照三類」僅為歷史決策，不得作為現行白名單。法定硬擋／可補正／緊急 break-glass 仍沿用，但不得繞過現行六類與官方碼表紅線。
6. **技術棧**：HAPI FHIR + PostgreSQL（docker）｜ NestJS(TS) BFF ｜ React+TS+Vite 前端。

## 待確認（不阻擋 P0 地基，阻擋領域建模定案）
🔴 v2.2 整批非作者審查與 L 級 final gate 尚未完成；FHIR server 現行實作已採 HAPI FHIR（是否更換不再是本批待選項）；🔴 TW LTC IG 生產開放時程仍待確認。

## 單一寫入者分工（QF-05，聯合開發不碰同檔）
| 元件 | 目錄 | writer |
|---|---|---|
| 基礎設施/FHIR 核心 | `infra/` | 子代理1 |
| 業務 BFF(NestJS) | `backend/` | 子代理2 |
| 前端(React) | `frontend/` | 子代理3 |
| FHIR IG/資料模型 | `packages/fhir-ig/` | 子代理4 |
| 依據/文件/總控 | 根目錄 docs | Claude |
