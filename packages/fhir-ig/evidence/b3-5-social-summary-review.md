# Batch 3 評估量表 — B3-5 社會/靈性/綜合（8 量表，最後一批）施工證據

- Lane: worker-g（單寫者 `packages/fhir-ig/**`）｜Date: 2026-10-31 台北｜Risk: M
- 控制中樞：B3-4 驗收通過、續 B3-5 清完 34。生成器沿用 `src/generateAssessments.ts`（新增 B3_5；前批不動）。

## B3-5 範圍（8，全 residual）：social-function, spiritual, adaptation, health-habit, activity-need, disease-history, admission-health, assessment-summary

- 全列 residual（valueType/scoreRange/itemCount=null、item=display 骨架、source=residual-pending-official）：皆台灣專屬/綜整/病史型表單，無唯一公開計分工具，題項/值型別/計分待官方 26·28。
  - disease-history＝病史記錄（非計分量表；臨床診斷另見後端 MODULE-CONDITION）。
  - assessment-summary＝評估總表（各量表綜整、非單一計分）。
  - admission-health＝入住綜合評估表。
- 三護欄：① 無臨床切點（clinicalThresholds 全 residual-L-level）；② 不臆造；③ 每量表標 source。

## 產出（Batch3 全數完成）
- `output/Questionnaire-ltcs-*.json`：B3-5 新增 8，**Batch3 累計 34 全量表**。
- `output/assessment-value-domains.json`：**34 量表** dispatch（後端 assessment-validation 擴充用）。
- GB-B3 精確集合鎖→**34（全量表）**。

## self-check
- tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS：
  - B3 全 34 量表過 smoke+綁 profile/AssessmentType；精確集合=34（刪/多 code mutation 擋）；
  - 全量表 item display（公開 item→integer 回歸 mutation 擋）；residual 全 null；
  - 公開 6 具名值域抽驗（iadl/spmsq/ad8/gds15/eat10/pain）；
  - **切點硬掃全 34 量表(遞迴、半/全形) clean**（+注入/全形/巢狀 mutation）；
  - que-1 遞迴+非陣列 item 故意違規+陰性對照。

## Batch3 總結（34/34 canonical 完成）
- 公開工具（只填結構性已發表值域、無臨床切點）6：iadl 0–8、spmsq 0–10、ad8 0–8、gds15 0–15、eat10 0–40、pain 0–10。
- residual（結構骨架、題項/計分待官方 26·28）28。
- 後端 assessment-validation 可讀 output/assessment-value-domains.json dispatch（同 barthel/cms 模型）擴充；residual 者待官方表單增量。

## 殘留
1. 🔴 28 residual 量表題項/工具/計分待官方 26·28（官方來源到位後增量填）。
2. 🔴 臨床判讀門檻/分級＝L 級、回 Wilson/合格真人。
3. 🟡 中文數字詞切點掃描＝L4 殘留（非阻擋）；新 34 Questionnaire 待納官方 L2。

## 下一步
- 模組驗收 Codex 通過 → commit（附 ALL_SPECS 34 錨點）→ 回報控制中樞 Batch3 34/34 完成 → 待命交棒 p0b 後端擴充。
