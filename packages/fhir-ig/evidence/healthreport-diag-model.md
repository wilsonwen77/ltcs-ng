# 健康報告智能歸檔模型（DiagnosticReport/DiagnosticObservation）— Codex 複審證據

> 狀態＝**Codex R1 退修已修到可交付點、本機全綠**；R2 Codex 依控制中樞「收尾/token 省」未自跑＝verification debt，待控制中樞複跑升綠＋L2 66/66＋（如需）R2 Codex。

## 交付物（packages/fhir-ig/）
- `LtcsDiagnosticReport`(DiagnosticReport)：status(diagnostic-report-status)/category(綁 ReportType extensible)/code(LOINC 殘留 1..1)/subject→LtcsPatient/effective[x](dateTime|Period)/result(0..*→LtcsDiagnosticObservation)/presentedForm(R4 Attachment)；care-setting+tenant。
- `LtcsDiagnosticObservation`(Observation 趨勢)：status/code(1..1)/subject→LtcsPatient/effective[x](dateTime|Period|Timing|instant 四型)/value[x]=Quantity **patternQuantity.system=UCUM(profile 層鎖)**/referenceRange；care-setting+tenant。
- `ReportType` vendor CS/VS：5 內容雜湊碼(檢驗/影像/生理量測/體檢/其他診斷報告)；vendor PoC、官方 LOINC/category 碼殘留不捏造。

## Codex R1 退修 → 修（2 Major+1 Minor，全成立）
- 🔴 UCUM 沒鎖進 profile(Quantity.system/code R4 0..1，官方 validator 會放行無 UCUM) → value[x] 加 `patternQuantity.system=http://unitsofmeasure.org`（VitalSign 同根一併補；實測兩 SD 已含）。
- 🔴 DiagnosticObservation effective 誤拒合法 instant/Timing(Observation.effective[x] 四型) → 改 EFFECTIVE_CHOICES 四型＋補 effectiveInstant/effectiveTiming allow 測試；DiagnosticReport/MedAdmin 維持 2 型(R4 正確)。
- 🟡 category 錯誤訊息寫 "topic" → topicIndicatorIssue 加 label、category 傳 "category"。

## 本機新鮮證據（修後 full build）
- tsc 0／build 0／validate 0 問題 unpaired=0（40 CS+46 VS+77 clinical(66 profile+11 ext)+28 SearchParameter+4 ConceptMap）／selftest 全擋+3陰性 CLEAN／term ALL PASS（diagnostic allow/deny+effective 四型 allow+UCUM+真 mutation；既有批次無回歸）。
- 實證：VitalSign/DiagnosticObservation value[x] SD 含 patternQuantity.system=UCUM；effectiveInstant/effectiveTiming allow PASS。

## 紅線
- 無 Money/Claim/申報/薪資欄位；OCR 實際 API=backend 階段(需 Wilson 金鑰/成本)非本批。presentedForm=R4 Attachment(歸檔走 LtcsDocumentReference/attachment.url，R4 無直連元素)。

## 殘留
- 🔴 R2 Codex 未自跑(收尾/token 省)＝verification debt；待控制中樞複跑＋（如需）R2。
- 🔴 報告/營運官方 LOINC/指標碼＝殘留待 Wilson。
- 🔴 L2 官方 validator 現 62/62；66 profiles 待 Lane-I 補跑。
