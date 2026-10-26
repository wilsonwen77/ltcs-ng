# Batch6 組C（伙食 NutritionOrder＋文件 DocumentReference）— Codex 非作者複審證據（存 repo）

> worker-g(Lane-G) 存於 packages/fhir-ig/evidence/。原始輸出：Lane-G scratchpad codex-review-laneG-b6c(-r2).out.txt。
> ⚠️ 狀態＝**Codex R2 通過（0 Critical/0 Major）、Minor 已修**；待控制中樞獨立複跑升綠。

## 交付物（2 張 R4 constraint profile，structuredefinitions/clinical/）
- `LtcsNutritionOrder`(NutritionOrder)：status(request-status)、intent(request-intent)、patient→LtcsPatient、dateTime(必填)、oralDiet.type(殘留，繼承 R4 example binding)；care-setting+tenant。
- `LtcsDocumentReference`(DocumentReference)：status(document-reference-status)、type(殘留，繼承 R4 preferred/LOINC)、subject→LtcsPatient、content.attachment(1..1)；care-setting+tenant。
- care-setting/tenant context 加入 NutritionOrder/DocumentReference。計數 58→60。**無新鑄代碼**(CS 仍 37)。

## 兩輪 Codex 複審（QF-06）
- **R1 退修**：2 Major+1 Minor — (1)required binding 成員未驗(status:"bogus" 漏；VERIFY.md:20 明列 smoke 職責)；(2)attachment 契約不一致(profile 鎖 1..1、smoke 多要求 url|data，R4 允許無內容 Attachment)；(3)Minor 殘留用詞不精確。
- **R2 通過**：0 Critical/0 Major，1 不阻擋 Minor（VS 內部名 `medicationadministration-status` 應為官方 `medication-admin-status`，碼集正確）。Codex 逐碼矩陣：9 個 status/intent 欄位所有合法 R4 碼全通過、bogus/缺值全拒；attachment profile↔smoke 一致；用詞符合官方 R4。

## R2 後 Minor 修（worker-g，Codex 明示記 Minor ledger、不需 Wilson/不需新輪）
- `medicationadministration-status` → 官方 canonical `medication-admin-status`（R4_STATUS 鍵 + MedAdmin 呼叫 + 測試標籤；碼集不變）。自驗：舊名 grep=0、tsc0/build0/term ALL PASS。

## 關鍵修法（R1→R2）
- 新增 R4_STATUS 碼集 + statusMembershipIssue，**套用全部 7 個 profile**（組C 新增＋組A/B 補強一致）：event-status/observation-status/medicationrequest-status+intent/medication-admin-status/request-status+intent/document-reference-status。absent→required、∉set→invalid。
- attachment 契約對齊 profile（存在為物件即可；R4 允許無 data/url）。
- 殘留用詞精化：oralDiet.type/DocumentReference.type「不新增本地 binding、繼承 R4 example/preferred」；R4 質地=oralDiet.texture.modifier、稠度=fluidConsistencyType。

## 本機新鮮證據（Lane-G 實跑；Minor 修後）
- tsc 0／build 0／validate 0 問題 unpaired=0（71 clinical=60 profile+11 ext）／selftest 全 BLOCKED+3 陰性 CLEAN／term ALL PASS（NutritionOrder allow+7 deny、DocumentReference allow+7 deny、組A/B status invalid 補強 deny、attachment 無 url/data=allow、真 mutation）。

## 碼清單（供 p0b 消費對齊；組C）
- **伙食組成**：重用既有 `Dishes`(主食/主菜/青菜/副食/副菜/湯)、`MeatVegetarian`(素/葷) canonical＋內容雜湊碼；**不新鑄**。
- **飲食質地/型態**(軟質/流質/普通/管灌)：盤點無碼表→🔴 殘留不捏造；oralDiet.type 繼承 R4 example binding(R4 質地=texture.modifier、稠度=fluidConsistencyType)。
- **文件類別**：🔴 殘留不捏造；DocumentReference.type 繼承 R4 preferred binding(LOINC 文件碼)。

## 殘留
- 🔴 飲食質地/文件類別正式碼待政府/營養/LOINC 標準碼(紅線不捏造)。
- 🔴 官方 HL7 validator 完整驗證待容器 java（Lane-I image）。
