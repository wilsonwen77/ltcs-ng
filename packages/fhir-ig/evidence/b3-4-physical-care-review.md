# Batch 3 評估量表 — B3-4 生理/照護（6 量表）施工證據

- Lane: worker-g（單寫者 `packages/fhir-ig/**`）｜Date: 2026-10-31 台北｜Risk: M
- 控制中樞：B3-3 驗收通過、續 B3-4，同三護欄。生成器沿用 `src/generateAssessments.ts`（新增 B3_4；前批不動）。

## B3-4 範圍（6）：pain, eat10, incontinence, swallow-function, oral-health, wound

| 量表 | valueType | scoreRange | 題數 | source | 說明 |
|---|---|---|---|---|---|
| pain | int | **0–10** | 1 | **public** | NRS 數字評定量表(公開)；後端 MODULE-PAIN 已用 0–10；單項。無臨床切點(≥7 分級＝residual) |
| eat10 | int | **0–40** | 10 | **public** | EAT-10(Belafsky 2008 公開)10 題×0–4、總分 0–40。無臨床切點(≥3 異常＝residual) |
| incontinence | null | null | null | residual | MOHW/機構專屬、工具不唯一；待官方 |
| swallow-function | null | null | null | residual | 工具不唯一(GUSS/VFSS/臨床)；待官方 |
| oral-health | null | null | null | residual | 公開工具如 OHAT，台灣版本不唯一；待官方 |
| wound | null | null | null | residual | 工具不唯一(NPUAP 分期/PUSH)；後端 MODULE-WOUND 已用 NPUAP 分期(coded)，canonical 層保守 residual 不重複臆造 |

- 三護欄：① 無臨床判讀門檻/切點（NRS 分級、EAT-10≥3、吞嚥/壓損分級＝residual-L-level 回 Wilson）；② 公開 2 只填已發表結構性值域(pain 0–10 後端已確立、eat10 0–40/10)、item 全 display 骨架；residual 4 全 null 不臆造；③ 每量表標 source。
- pain/wound 與後端既有模組一致性：pain 0–10 對齊 MODULE-PAIN；wound 不與 MODULE-WOUND 的 NPUAP coded 重複、canonical 層待官方量表定義。

## 產出
- `output/Questionnaire-ltcs-{pain,eat10,incontinence,swallow-function,oral-health,wound}.json`（6；item=display）。
- `output/assessment-value-domains.json`：擴為 **26 量表**（B3-1 6+B3-2 8+B3-3 6+B3-4 6）dispatch。
- GB-B3 精確集合鎖→26；具名值域抽驗加 eat10(0–40/10)、pain(0–10/1)。

## self-check
- tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（26 量表全驗、精確集合=26、全 item display、公開 item→integer 回歸 mutation、刪/多 code mutation、具名值域含 eat10/pain）。

## 殘留
1. 🔴 residual 4(incontinence/swallow-function/oral-health/wound)題項/工具/計分待官方 26·28。
2. 🔴 臨床判讀門檻＝L 級回 Wilson。
3. 🟡 pain 部位/性質、eat10 題目文字依官方表單；新 6 Questionnaire 待官方 L2。

## 進度
- Batch3：B3-1(6)+B3-2(8)+B3-3(6)+B3-4(6)=26/34。剩 B3-5 社會/綜合(8)。

## 異質複審（QF-18 模組驗收）
- R1（Codex）→ 退修（**Critical**）：pain sourceNote 寫了 `≥7`、eat10 寫了 `≥3 異常`＝臨床判讀切點數字落入產物（違護欄1）；現有護欄（控制中樞只掃 clinicalThresholds 欄位）未攔截。
- 修（本輪）：
  1. 移除 pain/eat10 sourceNote 的 `≥7`/`≥3` 數字，改「嚴重度/異常判讀分級＝residual-L-level、不寫門檻、回 Wilson」。
  2. **系統性護欄**：GB-B3 新增「切點硬掃」——掃全 26 量表的 sourceNote + Questionnaire description + item text，比較運算子接數字(≥N/≤N/>N/<N)即命中→擋；結構性範圍「0–10」(en-dash)不誤判；加注入 `≥7` mutation 證明為真鎖。
  - 硬掃全 26 量表 clean＝已提交 B3-1/B3-2/B3-3 亦無切點數字（無需回溯修）。
- 新鮮證據：tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（含切點硬掃 clean + 注入 mutation）。
- R2 delta-only 複審：見 scratchpad codex-review-laneG-b3-4-r2。

## 下一步
- R2 delta 複審通過 → commit → 回報控制中樞 → 續 B3-5（最後一批 8，清完 34）。
