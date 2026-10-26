# 備料下批三件（Questionnaire/QR＋MedicationStatement＋AuditEvent）— Codex 大審證據

> 狀態＝**Codex 大審 R3(最終輪)通過（0 Major；1 非阻擋 Minor 已修）**；待控制中樞複跑升綠＋Lane-I 補 L2 70/70。WORKFLOW-11 兩段式：中途不叫 Codex、三件齊才一次大審，退修只複審受影響範圍。

## 交付物（packages/fhir-ig/；66→70 clinical profile）
- `LtcsAssessmentQuestionnaire`(Questionnaire)：name/status(publication-status)/subjectType 僅限 Patient(patternCode)/code 綁 AssessmentType(extensible,重用 36 碼)/item(min1)+item.linkId+item.type(綁 R4 item-type)。baseDefinition=R4 base；SDC 3.0.0 進階對齊=殘留(誠實)。
- `LtcsAssessmentResponse`(QuestionnaireResponse)：questionnaire(canonical targetProfile→Questionnaire)/status(questionnaire-response-status)/subject→LtcsPatient/authored/item(min1)+item.linkId。
- `LtcsMedicationStatement`：status(medication-statement-status)/medication[x](藥品碼殘留)/subject→LtcsPatient。
- `LtcsAuditEvent`：type(R4 audit-event-type Coding)/recorded/agent(min1)+agent.who→Practitioner/Role/source.observer。
- 無新鑄 vendor 碼(重用 AssessmentType＋R4 標準狀態碼)；新增 R4_STATUS: questionnaire-response-status/medication-statement-status。types.json 自動納 4 新 profile(77 profile/self-check PASS)。

## 盤點（WORKFLOW-11 第7 規格對齊，Codex 確認🟢）
排班/服務紀錄/給藥 eMAR 皆已蓋(Batch5/6)＝不重建；三件為 MATRIX Batch3(Questionnaire+QR)/Batch6(MedStatement)/Batch9(AuditEvent) 真缺口，未多做/少做/做歪。

## 大審三輪（QF-06/QF-20；兩段式）
- R1 退修 3 Major：Questionnaire 假綠(subjectType/item.type/parent item)、QR/MS 未用共用 referenceIssue(誤擋合法 Patient)、證據計數矛盾。
- R2 退修 2 Major：subjectType profile(patternCode=全須 Patient)↔smoke(.includes 容許混)不一致、referenceIssue 未查 Reference.type 一致性。
- R3 通過：subjectType smoke 改 every===Patient(對齊 profile)；referenceIssue 加 Reference.type 一致性(衝突擋、非 REST URL+type 正解)。Codex 84-case(14 subject×6 Reference)矩陣全對；1 非阻擋 Minor(註解「須含」→「僅限」Patient)已修。

## 本機新鮮證據（Minor 修後 full build）
- tsc 0／build 0／validate 0 問題 unpaired=0（40 CS+46 VS+6 Basic+54 Extension+81 clinical(70 profile+11 ext)+28 SearchParameter+4 ConceptMap）／selftest 全 BLOCKED+3 陰性 CLEAN／term ALL PASS(Q/QR/MS/AE allow/deny+真 mutation；13 subject validator 統一 referenceIssue 無回歸)／typetable 77 profile self-check PASS。

## 紅線
- 無 Money/Claim/申報/請款/薪資/給藥閉環；官方碼(LOINC/題項/藥品)缺一律殘留不捏造；OCR API=backend 階段待 Wilson。

## 殘留
- 🔴 官方 LOINC/政府碼＝紅線待 Wilson→ConceptMap。
- 🔴 官方 L2：62/62 為 2026-10-24(當時 62)；新增 8→現 70，待 Lane-I 補跑 70/70(新 8 張目前僅 L1 smoke 綠)。
- 🟡 SDC 3.0.0 進階特性對齊＝roadmap(baseDefinition=R4 base)。
