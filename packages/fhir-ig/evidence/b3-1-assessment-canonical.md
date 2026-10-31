# Batch 3 評估量表 canonical — B3-1 身體功能/ADL（6 量表）施工證據

- Lane: worker-g（單寫者，僅 `packages/fhir-ig/**` canonical/IG 檔）
- Task: ltcs-ng-program-continuous-20261023 / Batch3 評估量表 canonical / 子批 B3-1
- Date: 2026-10-31 台北｜Risk: M（FHIR canonical 結構；臨床判讀門檻＝L 級一律 residual、回 Wilson）
- 控制中樞核可：方案 A（分層交付）＋批次 B3-1~B3-5；三護欄嚴守。

## B3-1 範圍（6）：adl, iadl, frailty, physical-fitness, rehab, wheelchair

## 三護欄落實（逐量表來源標注，QF-08 可溯）
| 量表 | valueType | scoreRange | 來源 source | 說明 |
|---|---|---|---|---|
| iadl | int | **0–8**（n=8） | **public-instrument-published** | Lawton-Brody IADL（1969 公開）8 功能域、已發表總分 0–8（高分=獨立）。8 域 item type=integer。男 5 項/女 8 項變體＝residual。僅結構性上下界，**無臨床切點** |
| adl | **null** | null(residual) | residual-pending-official | ADL 工具不唯一（Barthel 已另列 barthel 0–100）；確切量表/值型別/計分待官方 26·28，不預設契約 |
| frailty | **null** | null(residual) | residual-pending-official | 衰弱工具不唯一（Fried/CFS/SOF/SPPB）；待官方，不預設契約 |
| physical-fitness | **null** | null(residual) | residual-pending-official | 多項測量組非單一總分；測項/單位待官方 |
| rehab | null | null(residual) | residual-pending-official | MOHW/機構專屬；題項/值型別待官方 |
| wheelchair | null | null(residual) | residual-pending-official | MOHW/機構專屬；題項待官方 |

> residual 5 量表：valueType=null（不預設後端計分契約）、骨架 item type=**display**（不收答、免 que-1）。iadl（公開）保留 int + 8 個 integer 域 item。

## 異質複審（QF-18 模組驗收）
- R1（Codex 非作者）→ **退修**（無 Critical、無臨床切點＝護欄1 守住；3 Major）：
  1. 3 份空 `group` item 違反 FHIR R4 que-1（smoke 未檢 que-1 故假綠）。
  2. residual 骨架仍預寫計分語意（adl/frailty int、physical-fitness mixed、可答 integer）。
  3. GB-B3 值域不變式假綠（iadl 只檢 max；residual 未擋 valueType）。
- 修法（本輪）：residual 5 量表 valueType→null＋item→display；smoke validator 補 que-1 檢查；GB-B3 補強（iadl min/max/itemCount/valueType、residual valueType=null、display 檢查）＋ que-1 故意違規＋陰性對照。
- R2 delta → 退修（1 Major）：que-1 只檢最外層、巢狀空 group 可繞過。修：item 檢查改**遞迴走訪**（每層 linkId/type/que-1）＋補「第二層空 group→擋」故意違規與「兩層合法 group→放行」陰性對照。
- R3 delta → 退修（1 Major）：非陣列 `item`（物件/字串/null）繞過遞迴。修：item.item 若存在**必須是陣列**否則擋、allDisplay 同步拒非陣列＋補「item.item=物件/字串→擋」故意違規。Codex 確認**實際 6 產物乾淨**（無臨床切點、residual 全 display、iadl Lawton 0–8 未破壞）。
- **QF-20 停損（L 第 3 輪）**：R1→R3 皆屬「smoke validator 對畸形 JSON 型別的逐層防禦」同一根因；已修 R3 重現之非陣列繞過。更深的畸形型別混淆（linkId/type 本身被換成物件/數字等）屬 **VERIFY.md 已載明「畸形 JSON 防禦＝L2 官方 validator」邊界**（Batch6 已定調的同根打地鼠），依 QF-20 三輪上限**停損、不開 R4**，列為 L2 殘留。模組驗收交控制中樞親驗裁定。
- 新鮮證據：tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（含 que-1 遞迴＋非陣列 item 共 5 故意違規＋2 陰性對照）。

- **護欄1**：scoreRange 僅 iadl 填公開已發表結構上下界（0–8）；其餘 null。**無任何臨床判讀門檻/切點**（每列 `clinicalThresholds=residual-L-level`）。
- **護欄2**：MOHW 專屬（含本批 adl/frailty/physical-fitness/rehab/wheelchair 的題項）只建結構骨架、內容 residual、不臆造。
- **護欄3**：每量表 `source` 標 public 或 residual，可溯。

## 產出（packages/fhir-ig/，單寫者）
- `output/Questionnaire-ltcs-{adl,iadl,frailty,physical-fitness,rehab,wheelchair}.json`：6 Questionnaire canonical（綁 LtcsAssessmentQuestionnaire profile + AssessmentType code；每個 ≥1 結構 item 滿足 profile item min1）。
- `output/assessment-value-domains.json`：值域/值型別 dispatch 表（後端 assessment-validation 擴充用，同 barthel 0–100 / cms coded 模型；含 backendAlready barthel/cms 參照）。
- `src/generateAssessments.ts`（新生成器，spec 驅動、逐批追加）；`package.json` build 鏈 + `assessments` script。
- 分數/等級 CodeSystem/ValueSet：本批 6 量表皆 score-type/residual → **N/A**（無公開非臨床分級碼集；後續批次有分級量表才產）。

## self-check（本機）
- tsc 0；build 0；validate PASS 0 structural issue（42 CS+49 VS，unpaired=0；Questionnaire 實例非 CS/VS 不影響配對）。
- selftest 全 BLOCKED + 3 陰性對照 CLEAN。
- term ALL PASS，含 GB-B3：6 Questionnaire 過 smoke $validate + profile/AssessmentType 綁定 + 值域表誠實不變式（iadl 有 0–8、residual 全 null、每列 clinicalThresholds=residual-L-level）+ **故意違規 item=[] 被擋**（QF-08，profile item min1）。

## 殘留（🔴/🟡）
1. 🔴 adl/frailty/physical-fitness/rehab/wheelchair 的確切題項與計分＝待官方 26·28 表單（結構骨架已建）。
2. 🔴 所有臨床判讀門檻/切點＝L 級、回 Wilson／合格真人，不在本交付。
3. 🟡 iadl 男/女題數變體（5/8 項）確切計分待官方。
4. 🟡 官方 L2 需納入新 6 Questionnaire（Lane-I/harness 可擴，cache 已備）。

## 下一步
- 模組驗收非作者複審（Codex）通過 → 明確路徑 commit → 回報控制中樞 → 轉 p0b 擴充 assessment-codes/validation（讀 assessment-value-domains.json dispatch）。
- B3-2~B3-5 依同生成器續建。
