# 機構評鑑四大項 CodeSystem（FacilityAccreditationDomain）施工證據

- Lane: worker-g（單寫者 `packages/fhir-ig/**`）｜Date: 2026-11-03 台北｜Risk: M（非紅線結構分類、禁配分/題數/合格數字）
- 控制中樞續派（A2 喘息碼已驗收）。供評鑑自評頁（C2 骨架）結構碼。

## 產出（1 CodeSystem + 1 ValueSet，自動配對；content=complete count=4）
**FacilityAccreditationDomain**（機構評鑑四大項結構分類）：
- management-efficiency 經營管理效能／care-quality 專業照護品質／safety-environment 安全環境設備／client-rights 個案權益保障。
- 每碼 definition 只述領域內涵＋適用性（safety-environment 註「住宿式/社區式適用、居家式服務類得免」）；配分/題數/合格基準一律標「＝官方正本」、不寫數字。

## 護欄落實（🔴 紅線＝禁官方配分/題數/合格門檻數字）
- **四碼 definition/display 絕無滿分/合格/配分/題數之數字**；純描述＋「＝官方正本」。
- GB-GOV 紅線硬掃擴為 **4 gov CS**（FacilityServiceType/PersonnelCategory/RespiteServiceSetting/FacilityAccreditationDomain）：NFKC+toUpperCase＋金額/部分負擔/切點/給付碼 token＋**新增評鑑 `accred=/(配分|題數|滿分|及格|合格)\D{0,4}\d/`**；mutation 滿分100/合格70/配分20/題數15 命中、純描述「配分…＝官方正本」不誤判。

## self-check（台北 2026-11-03）
- typecheck0／build0／validate PASS0（46CS/53VS unpaired=0）／term FacilityAccreditationDomain 成員+content+精確四碼真鎖+definition PASS；GB-GOV 紅線硬掃 4 gov CS clean；評鑑 mutation 全命中；陰性對照不誤判。

## 異質非作者審查（Codex 模組驗收）
- **R1＝退修**。正面：四碼內容安全（無官方配分/題數/合格數字，「＝官方正本」純描述允許）、四碼集合真鎖正確。兩發現：
  1. 🟡 $validate-code 漏測 care-quality。
  2. 🟠Major：accred 可繞過——全形空白拆關鍵詞「配　分：１００」、數字距關鍵詞>4字、中文數字（滿分一百）。
- **本輪修復**：
  1. 補 care-quality 到 $validate-code 測試。
  2. accred 改 `accKw` 容內部空白＋擴關鍵詞（門檻/核定/權重/級分）＋距離放寬 12＋拆為 `accredNum`（阿拉伯）與 `accredCjk`（中文數字）。新增 mutation（配　分：１００/合格門檻…數字：70/滿分一百分/權重占十五 皆命中）＋陰性對照（四大項之一 中文「一」非配分 不誤判、機構24小時 不誤判）。
- **R2＝退修**：確認 R1 三案已修、care-quality 補齊、全驗證通過；新指出 (i)距離>12字仍漏 (ii)大寫中文數字壹佰/〇/廿未涵蓋 (iii)「核定日期2026」誤判。
- **本輪再修(R3 針對 R2)**：移除「核定」關鍵詞(修誤判)；中文數字集擴含大寫壹貳參…佰仟萬/〇/廿卅；距離 12→16；補 mutation(滿分壹佰/配分廿五/級分〇)＋陰性對照(核定日期2026 不誤判)。
- **R3＝通過**。Codex 明確歸類 **(乙) 黑名單理論不完備、非(甲)實際洩漏**：四碼 definition/display 無任何官方配分/題數/合格門檻/滿分數字、紅線正則命中0；R2 三點(距離16/大寫中文數字/移核定)均修復。Codex 端獨立重跑 typecheck/validate(46CS/53VS unpaired=0)/term 全通過。理論殘留：有界16字掃描仍可能漏超長距離/極冷僻寫法＝已知限制(非紅線洩漏)。QF-20 同根因三輪收斂達標。

## 殘留
1. 🔴 官方配分/題數/合格門檻/滿分＝紅線、待官方正本（Wilson；不在本 CS）。
2. 🟡 四大項↔官方題庫/配分權重對映＝待官方。
3. 🟡 新 CS/VS 待官方 L2。
4. 🟡 紅線掃描 E1/F1/GA09x 理論誤傷（沿用殘留、未命中現資料、非紅線繞過），未來可收緊 token 邊界。

## 下一步
- Codex 複審通過 → commit → 回報控制中樞新增四碼+hash（供 C2 評鑑自評頁引用）。
