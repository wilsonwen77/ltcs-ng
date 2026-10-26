# Batch6 組A（服務紀錄 Procedure＋活動/生命徵象 Observation）— Codex 非作者複審證據（存 repo）

> worker-g(Lane-G) 存於 packages/fhir-ig/evidence/。原始完整輸出在 Lane-G scratchpad：codex-review-laneG-b6a(-r2/-r3).out.txt。
> ⚠️ **本件狀態＝退修(R3)已修、但 R3 修補未經非作者複審（QF-20 三輪上限）＝verification debt**，待控制中樞裁示（見末節）。

## 交付物（3 張 R4 constraint profile，皆 structuredefinitions/clinical/）
- `LtcsServiceRecord`(Procedure)：status、code(1..1)、subject→LtcsPatient、performed[x](1..1)、performer(min1)+performer.actor→LtcsPractitioner/Role；care-setting+tenant。
- `LtcsActivityRecord`(Observation)：status、code(1..1)、subject；category 不硬綁(誠實)；care-setting+tenant。
- `LtcsVitalSign`(Observation)：status、category=vital-signs、code(1..1)、subject、effective[x](1..1)、value[x]=Quantity(需 UCUM)；care-setting+tenant。非官方 R4 VitalSigns profile(LOINC 綁定殘留)。
- 新增 Extension context：care-setting / tenant 加入 Procedure。
- 計數 53→56 clinical profile（README/header 同步）。**無新鑄代碼**（CS 仍 37）。

## 三輪 Codex 非作者複審（QF-06/QF-20，逐字關鍵判定）
- **R1 退修**：3 Major — (1)care-setting/tenant context 漏 Procedure；(2)ServiceRecord code 1..1 未檢+fixture 無 code=false-green；(3)VitalSign code 未檢+Quantity 無單位放行+未承接 vital-signs 語意。🟠 performer 基數 profile↔validator 不一致。🟡 README:47 殘影。→ 全修。
- **R2 退修**：R1 修補全確認關閉；挖出 3 新 Major false-green — (1)choice 欄位只比前綴(performedBogus/effectiveBogus 冒充)；(2)performer `filter(Boolean)` 漏空殼 `[{有效},{}]`；(3)空殼 `code:{coding:[{}]}`、UCUM `code:" "` 繞過。→ 全修（白名單+逐筆驗+hasCode 收緊）。
- **R3 退修（最終輪）**：7 個 R2 反例全確認關閉；最終攻擊再挖 2 Major+1 Minor — (1)合法欄名包錯型別仍假綠(performedPeriod:"字串"、performedAge:{}、effectiveInstant:{}、performedDateTime:null)；(2)逐筆 performer 誤擋 R4 合法邏輯參照(actor.identifier)；(3)零寬空白 ​ 穿透 trim。Codex 明示「QF-20 第三輪到此停止，不延伸第四輪自我核准」。

## R3 後修補（worker-g，依 Codex R3 明示；**此批未再過 Codex＝verification debt**）
- choice：`singleLegalChoice` 加 R4 值型別檢查(CHOICE_VALUE_KIND)——字串型須非空白字串、物件型須非空物件；錯型別/空物件/null 皆擋。
- performer：接受 R4 合法邏輯參照(actor.identifier；有 actor.type 則檢型別)，仍擋空殼 `{}`。
- 空白：新增 `isBlank()` 去除標準+零寬空白(​‌‍﻿)；hasCode 與 UCUM code 改用之。
- 新增對應 deny/allow：錯型別 choice、空物件 choice、零寬 code/UCUM、邏輯參照 allow。

## 本機新鮮證據（Lane-G 實跑；R3 修補後）
- npx tsc --noEmit → 0
- npm run build → 全 0
- npm run validate → 37 CS+43 VS+6 Basic-profile+54 Extension+67 clinical(56 profile+11 ext)+28 SearchParameter+4 ConceptMap, 0 問題, unpaired=0 / 0
- npm run validate:selftest → 全故意違規 BLOCKED + 3 陰性對照 CLEAN / 0
- npm run term → ALL PASS；ServiceRecord(allow+9 deny)/ActivityRecord(allow+3 deny)/VitalSign(allow+11 deny)+真 mutation(缺 code 真驗證器擋、放寬版放行)

## 碼清單（供 p0b 消費對齊；組A）
- **服務類型**：重用既有 `ServiceType`(home/community/institutional/mixed 遞送模式)、`ServiceItemType`(自費/補助) canonical；**不新鑄**。
- **服務細項（照顧服務給付碼）**：政府正式碼＝🔴 紅線殘留，未鑄本地目錄（不捏造）。ServiceRecord.code 僅限基數、未綁本地 VS。
- **活動類型 ActivityType**：盤點無列舉碼源（舊站自由輸入）→ 🔴 不鑄、留殘留；ActivityRecord.code 誠實不綁(允許 text)。
- **生命徵象 code**：LOINC 官方碼＝🔴 殘留；VitalSign.code 未綁本地 VS、value 需 UCUM 單位。
- （組B 給藥途徑 `Dosage` 已存在 27 碼/原註 70+；組C 伙食 `Dishes`/`MeatVegetarian` 存在，惟「飲食質地型態」如軟質/流質 無碼表＝組C 需從盤點鑄或留殘留。）

## 兩項語意（控制中樞已認可 worker-g 保守誠實預設）
- VitalSign 不正式承接官方 R4 VitalSigns profile（LOINC 到位再收緊）。
- ActivityRecord category 不硬綁 observation-category#activity（LTC 活動範圍更廣）。

## 殘留
- 🔴 **R3 修補未經非作者複審（QF-20 三輪上限）＝verification debt**；控制中樞須(a)自行重跑上列驗證接受、或(b)開新審查者小修補任務（限 validator 型別檢查）再升綠。不得由 worker-g 自跑第四輪自我核准。
- 🔴 官方 HL7 validator 完整驗證待容器 java（Lane-I image）。
- 🔴 服務給付碼/活動類型/LOINC 官方碼＝紅線待政府碼+Wilson。
- 🔴 UCUM code 真實有效性（非僅非空）待官方 terminology server/validator。
