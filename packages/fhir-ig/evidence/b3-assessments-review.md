# 組2（34 評估表 Observation profile）— Codex 非作者複審證據（存證於 repo）

> worker-g 存於 packages/fhir-ig/evidence/。原始完整輸出在 Lane-G scratchpad：codex-review-laneG-b3-assess(-r2/-r3).out.txt。

## R3 判定（關鍵行，逐字摘錄）
> 結論：退修，僅 1 個新 Minor（VERIFY.md:19「兩個陰性對照」應為三個）；不需 Wilson。
> - 已修正 README:75 計數清楚，36+8+4+5=53 profiles，另列 11 clinical extensions；vendor-custom-flag+53 Extension=54，與驗證輸出一致。
> - 「19 clinical profile／19 profiles／共 19」及臨床語境擴大搜尋皆 0 命中。其餘 19 僅 Relation 的合法 19 概念。
> - 獨立重跑 tsc/build/validate/selftest/term 全 exit 0；自測全 BLOCKED、3 陰性對照 CLEAN；265 檔 SHA-256 差異 0。
> - physical-fitness 入/nutrition 出(集合正確)已於 R2 確認。

## R3 後封板修（worker-g，依 Codex 明示）
- VERIFY.md:19「CodeSystem 與 CapabilityStatement 兩個陰性對照」→「CodeSystem、CapabilityStatement 與 ConceptMap 三個陰性對照」。
- 自驗：grep「兩個陰性對照」=0；tsc 0／build 0／validate 0 問題 unpaired=0／selftest 全擋+3 陰性對照 CLEAN exit0。

## R1/R2 要點
- R1 退修：Observation profile 結構 A 全量通過、B 36 碼語意碼非雜湊、C 重用、D value 不硬限誠實；Major=來源集合錯(漏 physical-fitness、多 nutrition)。
- R2 退修：Major 已修(physical-fitness 入/nutrition 出+集合測試)；僅剩 README 計數 Minor。

## 本機新鮮證據（Lane-G 實跑）
- tsc 0／build 0
- validate → 37 CS + 43 VS + 6 Basic-profile + 54 Extension + 64 clinical(53 profile+11 ext) + 28 SearchParameter + 4 ConceptMap, 0 問題, pairing unpaired=0, exit 0
- selftest → 全故意違規 BLOCKED + 3 陰性對照(CodeSystem/CapabilityStatement/ConceptMap) CLEAN, exit 0
- term → AssessmentType 36 碼(含 physical-fitness 不含 nutrition) + Barthel/Transport/BedAssignment 全 deny+mutation, ALL PASS, exit 0

## 殘留
- 🔴 官方 HL7 validator 完整驗證待容器 java（Lane-I hapi-custom-image）。
- 🔴 評估 value[x] 型別未逐量表約束（本批不硬限，誠實；可後續精化）。
- 🔴 ConceptMap target 官方碼待 Wilson（紅線）。
