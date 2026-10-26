# @ltcs-ng/fhir-ig — 自家 FHIR IG（P0 PoC）

LTCS-NG 自家 Implementation Guide 草案。兩件事：
1. 把 29+ 張 KindItem 代碼表轉成 **FHIR CodeSystem + ValueSet**（補齊 code/system/version/status，非只顯示字）。
2. 為**非臨床/在地實體**建 **Basic+extension profile**（Wilson 2026-10-23 定案；type=Basic constraint＋欄位 Extension 定義，可攜）。

> 依據：`10_規範文件_FHIR對齊.md` §0/§1/§4、`SPEC-BASELINE.md`。
> ⚠️ 本 IG 為 **PoC draft（status=draft, version 0.1.0）**，未凍結、未跑官方 validator。

## Conformance 基線
| 項 | 值 |
|---|---|
| 本 IG | `tw.ltcs.ng` v0.1.0（draft, experimental） |
| FHIR | R4 `4.0.1` |
| 臨床對齊基線 | `tw.gov.mohw.twcore#1.0.0` + `tw.iii.ltc#1.1.0` |
| canonical base | `https://fhir.ltcs-ng.tw` |

常數集中在 `src/conformance.ts`。

## 產生物（只寫在本套件內）
```bash
npm i
npm run generate   # 讀 code_tables.json，輸出 output/ 與 structuredefinitions/
npm run typecheck
```
- `output/CodeSystem-*.json`（40 張：30 代碼表＋basic-resource-type＋9 vendor 術語，含 QualityIndicator/OperationalIndicator/ReportType 內容雜湊碼）、`output/ValueSet-*.json`（46 張：上述 40＋6 個狀態子集 Batch4 LtcsCarePlanStatus/LtcsActivityStatus/LtcsTaskStatus＋Batch5 LtcsSlotStatus/LtcsAppointmentStatus/LtcsHandoffStatus，狀態 VS compose 自 R4 狀態碼系統、無本地 CS）
- `output/terminology-index.json`（彙總：每表 url/version/status/concept 數）
- `structuredefinitions/StructureDefinition-<Name>.json`（6 個 Basic profile＋vendor-custom-flag Extension；臨床 profile 見 `clinical/`）
- `structuredefinitions/index.json`

輸入預設 `D:/life/LTCS-inventory/parsed/code_tables.json`（唯讀），可用 `npm run generate -- <path>` 覆寫。

## 標準 Resource 對齊策略（目標 vs 本輪實作）

**目標態**：臨床/照護/給付最終對齊 TW LTC IG（tw.iii.ltc / twcore）Profile（§3）。
**已建（誠實標示）**：**R4 base 的 constraint profile**（Batch1-2 主檔 8 張、Batch3 評估 36 張(Barthel/CMS+34 量表 LtcsAssessment*)、Batch4 照護計畫 `LtcsCarePlan/LtcsCareTeam/LtcsGoal/LtcsTask`、Batch5 排班派工交班交通 `LtcsSchedule/LtcsSlot/LtcsAppointment/LtcsHandoff/LtcsTransport`、Batch6 組A 服務紀錄/活動/生命徵象 `LtcsServiceRecord(Procedure)/LtcsActivityRecord/LtcsVitalSign(Observation)`、Batch6 組B 給藥 eMAR `LtcsMedicationRequest/LtcsMedicationAdministration`、Batch6 組C 伙食/文件 `LtcsNutritionOrder/LtcsDocumentReference`、Batch9 組1 品質報表 `LtcsQualityMeasure/LtcsQualityMeasureReport`、Batch9 組2 營運報表 `LtcsOperationalMeasure/LtcsOperationalMeasureReport`、健康報告歸檔 `LtcsDiagnosticReport/LtcsDiagnosticObservation`、評估表單 `LtcsAssessmentQuestionnaire/LtcsAssessmentResponse`、用藥史/稽核 `LtcsMedicationStatement/LtcsAuditEvent`，共 70，見 `structuredefinitions/clinical/`），綁既有自家 ValueSet；**對齊 twcore/tw.iii.ltc 官方 Profile 為殘留**（待載 IG + 官方 validator，需 java）。下表「目標綁定」為 roadmap，非「已採用」；交通車 LtcsTransport 為日照子系統特定（vehicle/care-setting 必填）。

| 概念 | R4 Resource | 本輪 profile（已建） | 目標對齊（待） |
|---|---|---|---|
| 機構/位置/床位 | Organization/Location | LtcsOrganization/LtcsLocation + BedAssignment(Basic) | twcore `Organization`/`Location` |
| 人員/角色 | Practitioner/PractitionerRole | LtcsPractitioner/LtcsPractitionerRole | twcore + tw.iii.ltc |
| 個案/住民 | Patient | LtcsPatient（care-setting/CMS/失能/居住/服務型態/福利/語言 extension） | tw.iii.ltc `LTCPatient` |
| 家屬 | RelatedPerson | LtcsRelatedPerson | twcore |
| 開案/給付 | EpisodeOfCare/Coverage | LtcsEpisodeOfCare/LtcsCoverage | tw.iii.ltc 支付 Profile |
| 評估（Batch3 核心） | Observation | LtcsBarthelIndex（Barthel 總分）、LtcsCmsAssessment（CMS 等級） | tw.iii.ltc `LTCPatientCMS` 等 |
| 照顧計畫（Batch4） | CarePlan/CareTeam/Goal/Task | LtcsCarePlan/LtcsCareTeam/LtcsGoal/LtcsTask（狀態綁 R4 子集 VS） | tw.iii.ltc `LTCCarePlan`/`LTCGoal` |
| 服務紀錄/活動/生命徵象（Batch6 組A） | Procedure/Observation | LtcsServiceRecord/LtcsActivityRecord/LtcsVitalSign（**已建**；VitalSign=誠實子集非官方 VitalSigns profile，LOINC 綁定殘留） | R4 + IG |
| 給藥 eMAR（Batch6 組B） | MedicationRequest/MedicationAdministration | LtcsMedicationRequest/LtcsMedicationAdministration（**已建**；route 綁 Dosage extensible，藥品碼=國家藥品碼殘留，不內建給藥閉環） | R4 + IG |
| 伙食/文件（Batch6 組C） | NutritionOrder/DocumentReference | LtcsNutritionOrder/LtcsDocumentReference（**已建**；飲食質地/文件類別碼=殘留不捏造，伙食組成可重用 Dishes/MeatVegetarian） | R4 + IG |
| 品質/統計報表（Batch9 組1） | Measure/MeasureReport | LtcsQualityMeasure/LtcsQualityMeasureReport（**已建**；QualityIndicator 內容雜湊 PoC，官方指標碼殘留；純統計、不涉申報/請款） | R4 + IG |
| 營運/統計報表（Batch9 組2） | Measure/MeasureReport | LtcsOperationalMeasure/LtcsOperationalMeasureReport（**已建**；OperationalIndicator 內容雜湊 PoC；純統計人次/量、無金額/給付/申報/薪資） | R4 + IG |
| 健康報告智能歸檔 | DiagnosticReport/Observation | LtcsDiagnosticReport/LtcsDiagnosticObservation（**已建**；ReportType 內容雜湊 PoC，報告 LOINC 碼殘留；value Quantity+UCUM+referenceRange；OCR API=backend 階段待 Wilson） | R4 + IG |
| 申報（Batch7） | Claim | （待建；金流/申報紅線待 Wilson） | R4 + IG |

代碼表 ValueSet：政府碼（CMS/服務碼/給付）**最終應綁 TW LTC IG 官方 ValueSet**；本套件產出的是在地營運碼（床位狀態、職類、關係…）的自家 CodeSystem/ValueSet。

## 哪些是 vendor custom（Basic+extension，可攜）
非臨床營運資料「無天然 FHIR 邊界」（§0/§1）。**Wilson 2026-10-23 定案＝Basic+extension**：以 R4 標準 **Basic** 承載，每型一個 **Basic constraint profile**（type=Basic, derivation=constraint；Basic.code 固定判別碼）＋欄位 **Extension 定義**（`structuredefinitions/extensions/`）。因基於標準 R4 Basic 表示，**具可攜性**；實際接受度依伺服器能力與官方 validator 驗證結果（未經官方驗證前不宣稱保證）。全部帶 `vendor-custom-flag` extension=true。

> **聲明（Codex M-01 修訂）**：這些為自家 Basic+extension profile；可攜於 R4，但
> **商業規則不內建驗證**（薪資計算、庫存會計、人力比邏輯皆不由這些定義強制），
> 且 **完整 profile 合規以官方 FHIR validator 驗證為準**（本機無 java，列殘留）。
> 對外交換仍可投影到更貼切的標準 Resource（見下表）。

| 實體 | 說明 | 對外交換（投影目標） |
|---|---|---|
| `Incident` | 意外事件主檔 | 無直接標準；僅去識別 Communication/AuditEvent 摘要或不輸出 |
| `NotificationObligation` | 法定通報義務 | 通報動作以 Task/Communication；期限/法源為內部欄位 |
| `StaffingRuleVersion` | 版本化人力比規則 | 純內部法規治理資料，不輸出 |
| `BedAssignment` | 床位指派 | 入住以 Encounter + Location；床位狀態機為內部 |
| `PayrollRun`（薪資） | 薪資批次 | 不以 FHIR 對外；需介接另走標準財務格式 |
| `InventoryItem`（庫存） | 庫存品項 | 藥品可考慮 Medication；一般耗材無標準對應，不輸出 |

## 代碼表轉換規則（§4）
- 來源只有顯示字 → 補 `code`（機器碼，與 display 區分）、`system`、`version`、`status=draft`。
- 內嵌碼（如 `PO(口服)`）→ 解析為 `code=PO` / `display=口服`。
- 其餘 → **內容雜湊碼** `<Table>-<sha256前8碼>`（由 `表名|display` 推導；同 display 永遠同碼、與陣列順序無關。Codex R3 指正：不可用序號，否則插入/重排跑號害歷史參照失真）。
- 文件佔位字（含「…」，如 Dosage「…(共70+給藥途徑碼)」）→ 跳過並計數。

## Gate#10 產物（本 lane 已產）
- `src/validate.ts`（+`npm run validate` / `validate:selftest`）：40 CS+46 VS+6 Basic profile+vendor-custom-flag+53 Extension+**70 clinical profiles（其中 36 張評估 Observation：Barthel/CMS+34 量表；8 主檔；4 照護計畫；5 排班派工交班交通；3 服務紀錄/活動/生命徵象 Batch6組A；2 給藥 eMAR Batch6組B；2 伙食/文件 Batch6組C；2 品質報表 Batch9組1；2 營運報表 Batch9組2；2 健康報告歸檔；2 評估表單 Questionnaire/QR；2 用藥史/稽核）**+11 clinical extension+CapabilityStatement+28 SearchParameter+4 ConceptMap 骨架 的**結構 smoke-test 驗證器**（含故意違規自測＋CodeSystem/CapabilityStatement/ConceptMap 陰性對照＋dependency 解析＋VS 配對 vendor/R4-subset 區分）。⚠️ 定位＝結構 smoke-test，非完整 profile 驗證（見 `VERIFY.md`）。
- `output/conformance-baseline.json`（`npm run baseline`）：凍結 conformance 基線，以 `infra/ig-packages.lock.json` lockRevision=3 為 SSOT，8 套件 sha256＋tw.iii.ltc 本機實測交叉驗證。
- `output/CapabilityStatement.json`（`npm run capstmt`）：terminology/conformance 面＋**Basic REST 面**（6 自訂實體 supportedProfile＋28 SearchParameter；Wilson 2026-10-23 定案 Basic+extension）。決策紀錄見 `output/capabilitystatement-decided.json`。
- `output/searchparameter-plan.json` + `output/searchparameters/`（`npm run searchparam`）：自訂實體 SearchParameter；plan 保留雙分支決策證據，`searchparameters/` 為 **final Basic 分支資源 28 個**（Wilson 定案）。

## 殘留 TODO（🔴/🟡）
- 🔴 未跑官方 FHIR validator / IG Publisher：本機無 java，僅做結構 smoke-test；完整 profile/terminology 驗證待容器內 java（Wilson 已拍 image:是，Lane-I 建）＋載 IG（見 `VERIFY.md`、`conformance-baseline.json` residuals）。
- ✅ **真 Basic profile 已建**（Wilson 2026-10-23 定案 Basic+extension）：6 個 StructureDefinition 轉為 Basic profile（type=Basic, derivation=constraint, baseDefinition=.../Basic；Basic.code 固定判別碼＋欄位以 extension slice），53 個欄位 Extension 定義於 `structuredefinitions/extensions/`。SearchParameter expression 的 extension URL 與之對齊。⚠️ 仍待官方 validator 做完整 profile 驗證（上一條）。
- 🟡 代碼碼值：雜湊碼為 PoC 內部碼，正式應對映政府/TW LTC IG 官方碼並出 ConceptMap（§4 不可變代碼＋ConceptMap）。
- 🟡 `Dosage` 來源不完整（僅 26 碼，原註「共70+」）；`Sex` 待補 unknown/未提供並區分法定/行政性別（§4）。
- 🟡 政府碼 ValueSet 綁定 TW LTC IG 官方，待 IG 生產開放時程（§9）。
