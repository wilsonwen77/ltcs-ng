# Batch6 組B（給藥 eMAR：MedicationRequest／MedicationAdministration）— Codex 非作者複審證據（存 repo）

> worker-g(Lane-G) 存於 packages/fhir-ig/evidence/。原始輸出：Lane-G scratchpad codex-review-laneG-b6b(-r2/-r3).out.txt。
> ⚠️ **狀態＝QF-20 三輪停損、需 Wilson/控制中樞裁決**（見末節「停損與裁決」）。

## 交付物（2 張 R4 constraint profile，structuredefinitions/clinical/）
- `LtcsMedicationRequest`(MedicationRequest)：status/intent(R4 base)、medication[x](1..1)、subject→LtcsPatient、dosageInstruction.route 綁 Dosage(extensible)；care-setting+tenant。
- `LtcsMedicationAdministration`(MedicationAdministration)：status、medication[x]、subject、effective[x](1..1)、performer(min1)+actor→Practitioner/Role、request→LtcsMedicationRequest、dosage.route 綁 Dosage(extensible)；care-setting+tenant。
- care-setting/tenant context 加入 MedicationRequest/MedicationAdministration。計數 56→58。**無新鑄代碼**(CS 仍 37；route 重用 Dosage)。

## profile 本體（IG 產物）— Codex 歷輪皆確認正確
R4 element order、baseDefinition、cardinality 收緊合法(performer 0..*→1..*)、choice 白名單、context 含 Medication*、誠實定性(不捏造藥品碼、route extensible、不內建給藥閉環/5R/請款/申報，與 p0b 紅線一致)。**未發現 IG 產物本身的結構錯誤。**

## 三輪 Codex 複審（QF-06/QF-20）
- **R1 退修**：3 Major shape false-green（Reference 空 identifier/非字串/錯 target 且誤擋絕對 URL、effective Period 空殼、route.coding 非陣列）。→ 修（共用 referenceIssue/referenceTargetType、Period 空殼、route 正規化）。
- **R2 退修**：R1 關閉；3 Major **同類更深變體**（Reference 混合形狀、choice 巢狀空殼 {start:[]/{}/零寬}、route 錯型別容器）。→ 修（referenceIssue 收緊鍵/型別、isEmptyValue、route 嚴格型別）。
- **R3（最終輪）需 Wilson**：R2 關閉；**又 3 Major 同根變體**，Codex 記憶體新增 20 對抗案例/16 false-green（reference:null+identifier 掩蓋、identifier 成員錯型別、_history 垃圾尾、literal 與 type 衝突、effectivePeriod{start:空,end:合法}、coding:[null]/["x"]/[123]）。Codex 明示：依 QF-20 停損、不得由 worker-g 自跑第 4 輪、交 Wilson 裁決。

## 本機新鮮證據（R2 修後；R3 findings 為 R3 當下狀態）
- tsc 0／build 0／validate 0 問題 unpaired=0（69 clinical=58 profile+11 ext）／selftest 全 BLOCKED+3 陰性 CLEAN／term ALL PASS（ServiceRecord/MedReq/MedAdmin 既有 allow/deny+mutation）。
- R3 的 16 個對抗 false-green 為「手刻 smoke validator 對人造畸形 JSON 的健壯性」缺口，**非 IG profile 產物錯誤**。

## 停損與裁決（QF-20；需 Wilson/控制中樞）
根本現象＝**VERIFY.md 已載明的「手刻完整結構驗證＝同根漏洞、打地鼠無止境」**。每輪關閉具名案例、下輪即生更深形狀變體；完整結構/型別驗證的唯一可信來源＝官方 HL7 validator(java，殘留)。profile 本體正確、與組A 升綠同屬「結構 smoke 層」。

**請裁決（worker-g 建議 A）**：
- **A（建議）**：接受組B profile 為結構層正確（同組A 升綠基礎），並**明定 smoke validator 的實例檢查邊界＝假設 well-formed FHIR JSON、只驗本 IG 的 profile 約束（cardinality/binding/target/code 存在/choice 名單），不負責防禦任意畸形 JSON**（寫入 VERIFY.md，對齊 L1/L2 邊界）；對抗性畸形輸入的完整防禦＝L2 官方 validator。理由：16 案例全為畸形 FHIR 形狀，屬官方 validator 職責；再手刻下去是 VERIFY.md 已判定的打地鼠，且不得為綠燈放寬判準。
- **B**：開新審查者小修補任務續硬化 smoke validator（控制者決定，非 worker-g 自跑；但本質仍打地鼠）。
- **C**：組B 擱置，待 Lane-I 官方 java validator image 就緒後以 L2 驗證。

## 殘留
- 🔴 QF-20 三輪停損、組B 未升綠，待 Wilson/控制中樞 A/B/C。
- 🔴 官方 HL7 validator 待 java（Lane-I image）＝完整結構/型別驗證唯一可信來源。
- 🔴 國家藥品碼/LOINC/給付碼＝紅線待官方碼，不捏造。
