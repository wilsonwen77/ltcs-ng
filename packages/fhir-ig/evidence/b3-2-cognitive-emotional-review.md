# Batch 3 評估量表 — B3-2 認知/情緒/精神（8 量表）施工證據

- Lane: worker-g（單寫者，僅 `packages/fhir-ig/**`）｜Date: 2026-10-31 台北｜Risk: M
- 控制中樞：B3-1 驗收通過、R3 停損接受、授權現在開 B3-2，同三護欄。
- 生成器：沿用 `src/generateAssessments.ts`（新增 B3_2 spec；B3-1 不動）。

## B3-2 範圍（8）：spmsq, ad8, ad8-early, gds15, bsrs, bsrs-emotion, cmai, emotion-problem

## 三護欄落實（逐量表來源標注）
| 量表 | valueType | scoreRange | 題數 | source | 說明 |
|---|---|---|---|---|---|
| spmsq | int | **0–10** | 10 | **public** | SPMSQ(Pfeiffer 1975 公開)已發表總分(錯誤題數)0–10；結構性、無切點 |
| ad8 | int | **0–8** | 8 | **public** | AD8(Galvin 公開)已發表總分 0–8；結構性、無切點 |
| gds15 | int | **0–15** | 15 | **public** | GDS-15(Sheikh & Yesavage 公開)已發表總分 0–15；結構性、無切點 |
| ad8-early | null | null | null | residual | 台灣「極早期」AD8 變體；題項/計分是否同標準 AD8 待官方 |
| bsrs | null | null | null | residual | BSRS 版本未定(BSRS-5 心情溫度計 0–20／完整版)；待官方 |
| bsrs-emotion | null | null | null | residual | BSRS 情緒子量表(台灣專屬/變體)；待官方 |
| cmai | null | null | null | residual | CMAI(公開 29 項 1–7)計分慣例多元(加總/頻率/子量表)+版本待官方→不預設契約 |
| emotion-problem | null | null | null | residual | 情緒問題評估(台灣專屬/機構表單)；待官方 |

- 護欄1：公開量表只填已發表結構性總分上下界+題數；**無任何臨床判讀切點**（憂鬱/失智分級＝residual-L-level 回 Wilson）。公開量表 item 用通用占位 label（不逐字重製量表題目）。
- 護欄2：residual 5 量表 valueType/scoreRange/itemCount=null、骨架 item=display（不收答、不臆造）。cmai 雖為已知公開工具，因計分慣例多元+版本未定，保守列 residual、不預設後端計分契約。
- 護欄3：每量表標 source（public/residual）可溯。

## 產出
- `output/Questionnaire-ltcs-{spmsq,ad8,ad8-early,gds15,bsrs,bsrs-emotion,cmai,emotion-problem}.json`（8；綁 LtcsAssessmentQuestionnaire+AssessmentType）。
- `output/assessment-value-domains.json`：擴為 14 量表（B3-1 6 + B3-2 8）dispatch。
- 分數/等級 CS/VS：本批皆 score-type(公開)/residual → N/A。
- GB-B3 selftest 改**資料驅動**（涵蓋全 14 量表）：每量表過 smoke+綁定、公開=非 null 值域、residual=全 null+display、具名值域抽驗(iadl/spmsq/ad8/gds15)、que-1 遞迴+非陣列 item 共 5 故意違規+2 陰性對照。

## self-check
- tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（14 量表全驗、護欄不變式、具名值域、故意違規套組）。

## 殘留
1. 🔴 residual 5 量表(ad8-early/bsrs/bsrs-emotion/cmai/emotion-problem)題項/版本/計分待官方 26·28。
2. 🔴 臨床判讀門檻/切點(SPMSQ/GDS-15/AD8 分級)＝L 級、回 Wilson。
3. 🟡 公開量表 item 為通用占位 label；確切題目文字依官方表單。
4. 🟡 新 8 Questionnaire 待納官方 L2。

## 異質複審（QF-18 模組驗收）
- R1（Codex）→ 退修（2 Major、無 Critical、無臨床切點）：
  1. selftest 未鎖「全 14 量表」（資料驅動動態長度，刪 code 仍綠）。
  2. 公開 3 表每題宣告 `integer`＝未支持答題型別契約（SPMSQ/AD8/GDS-15 實為 yes/no 或錯誤數）。
- 修（本輪）：
  1. GB-B3 加「精確 14-code 集合」斷言 + 刪 code/多 code 兩個 mutation 必失敗。
  2. 公開量表（含 B3-1 iadl 一併和諧化）item 改 `display` 骨架（不預設答題型別契約）；已發表總分範圍+題數只留於值域 metadata。
- 新鮮證據：tsc0／build0／validate PASS 0／selftest 全擋+3陰性／term ALL PASS（14 量表全驗、精確集合鎖+2 mutation、公開 display、residual display、具名值域、que-1 遞迴+非陣列 5 故意違規+2 陰性）。gds15 實測 15 display item。
- R2 delta-only 複審：見 scratchpad codex-review-laneG-b3-2-r2。

## 下一步
- R2 delta 複審通過 → commit → 回報控制中樞轉 p0b → 續 B3-3（風險/安全 6）。
