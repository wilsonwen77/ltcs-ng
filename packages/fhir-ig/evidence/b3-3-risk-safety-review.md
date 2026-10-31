# Batch 3 評估量表 — B3-3 風險/安全（6 量表）施工證據

- Lane: worker-g（單寫者，僅 `packages/fhir-ig/**`）｜Date: 2026-10-31 台北｜Risk: M
- 控制中樞：B3-2 驗收通過、指示立即開 B3-3，同三護欄。生成器沿用 `src/generateAssessments.ts`（新增 B3_3；B3-1/B3-2 不動）。

## B3-3 範圍（6）：fall-screen, fall-risk, pressure-injury-risk, restraint, medication-safety, urinary-catheter-removal

## 全列 residual（不臆造值域；逐量表 source=residual-pending-official）
| 量表 | 判定 | 說明 |
|---|---|---|
| fall-screen | residual | 跌倒篩檢工具不唯一（Morse/STRATIFY/Hendrich II）；台灣採用待官方 |
| fall-risk | residual | 公開工具如 Morse(0–125)/Hendrich II；台灣版本/計分待官方→不預設值域 |
| pressure-injury-risk | residual | 公開工具如 Braden(6–23)/Norton(5–20)；台灣版本/計分待官方→不預設值域 |
| restraint | residual | MOHW/機構專屬；**約束＝人身自由限制、L 級臨床/倫理判斷回 Wilson/合格真人** |
| medication-safety | residual | MOHW/機構專屬；題項/計分待官方 |
| urinary-catheter-removal | residual | MOHW/機構專屬；題項/判準待官方 |

- 三護欄：① 無任何臨床判讀門檻/切點（跌倒/壓損風險分級＝residual-L-level 回 Wilson）；② fall-risk/pressure-injury-risk 雖有公開工具(Morse/Braden)，因台灣採用版本不唯一，保守列 residual、**不臆造值域**（valueType/scoreRange/itemCount=null）；③ 每量表標 source，sourceNote 註明可能的公開工具但標待官方。
- restraint 另註：約束屬人身自由限制的高敏感臨床/倫理判斷，判準一律回 Wilson/合格真人（不在本結構交付）。

## 產出
- `output/Questionnaire-ltcs-{fall-screen,fall-risk,pressure-injury-risk,restraint,medication-safety,urinary-catheter-removal}.json`（6；綁 LtcsAssessmentQuestionnaire+AssessmentType；item=display 骨架）。
- `output/assessment-value-domains.json`：擴為 **20 量表**（B3-1 6 + B3-2 8 + B3-3 6）dispatch。
- GB-B3 selftest 精確集合鎖更新為 20。

## self-check
- tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（20 量表全驗、精確集合=20、全 item display、公開 item→integer 回歸 mutation、刪/多 code mutation、具名值域抽驗、que-1 遞迴+非陣列故意違規+陰性）。

## 殘留
1. 🔴 B3-3 全 6 量表題項/工具/計分待官方 26·28。
2. 🔴 臨床判讀門檻/風險分級＝L 級、回 Wilson；restraint 約束判準尤屬高敏感 L 級。
3. 🟡 新 6 Questionnaire 待納官方 L2。

## 進度
- Batch3：B3-1(6)+B3-2(8)+B3-3(6)=20/34。剩 B3-4 生理/照護(6)、B3-5 社會/綜合(8)。

## 下一步
- 模組驗收 Codex 複審通過 → commit → 回報控制中樞轉 p0b → 續 B3-4。
