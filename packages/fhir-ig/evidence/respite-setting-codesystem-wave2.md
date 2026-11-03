# Wave2 線A2 — 喘息服務型態 CodeSystem（RespiteServiceSetting）施工證據

- Lane: worker-g（單寫者 `packages/fhir-ig/**`）｜Date: 2026-11-03 台北｜Risk: M（非紅線場域分類、無金額/給付碼）
- 控制中樞派工（Wave1 A/ConceptMap 已驗收）。依據 §1.5g 喘息三模組之「型態」軸。

## 產出（1 CodeSystem + 1 ValueSet，自動配對；content=complete count=6）
**RespiteServiceSetting**（喘息服務「在何處提供」場域分類）：
- home 居家喘息／day-care 日間照顧喘息／residential 機構住宿喘息／small-scale-night 小規模多機能夜間喘息／community-station 巷弄喘息／**outdoor-extension 居家喘息延伸安全戶外(旗標)**（長照3.0、純場域旗標、與 home 併用）。
- 每碼含 definition（只描述服務場域；給付碼對映標「＝紅線待官方」、不寫實碼）。

## 護欄落實（🔴 紅線＝禁 GA 給付碼/金額）
- **definition 絕無 GA 給付碼（GA03/05/09…）、無金額/年度額度/部分負擔**；只描述場域＋標「給付碼對映＝紅線待官方」。
- GB-GOV 紅線硬掃擴為 **3 gov CS**（FacilityServiceType/PersonnelCategory/RespiteServiceSetting）：NFKC 正規化＋金額數字＋給付碼 token（半/全形 GA09/BA02…）＝clean。
- 既有範式：content=complete+count、CS↔VS 自動配對（45 CS/52 VS unpaired=0）、term $validate-code 成員（GA09 ∌ 被擋）、精確 6 集合鎖。

## self-check
- tsc0／build0／validate PASS 0（45CS/52VS unpaired=0）／term ALL PASS（RespiteServiceSetting 成員/content/精確集合/definition＋紅線硬掃 3 CS clean）。

## 異質非作者審查（Codex 模組驗收）
- **R1＝退修**。正面確認：六碼 definition/display 逐一檢查無任何 GA09/GA03/GA05/BA/CA/DA 實碼、無金額/額度/部分負擔/門檻數字（🔴 紅線內容乾淨）。三發現：
  1. 🟠Major：紅線硬掃可繞過缺口——漏 `ga09`(小寫)/`GA 09`(空格)/`部分負擔 20%`/`資格門檻 <70`，只證指定 mutation 命中。
  2. 🟡Minor：集合非陣列長度/唯一性真鎖（「正確碼數+重複碼」會漏過）。
  3. 🟡Minor(設計)：outdoor-extension 是修飾旗標非場域，單值 Code 無法同表 home+旗標。
- **本輪修復**：
  1. scan 加 `部分負擔\s*\d`/`自付\s*\d`/`\d\s*[%％]` 金額樣式、payCode 容空格 `\s?\d`、新增切點 `cutoff=[≥≤≧≦<>＜＞]=?\s*\d`、scan 改 NFKC+**toUpperCase**（涵蓋小寫）。新增 mutation（ga09/GA 09/部分負擔20%/資格門檻<70 皆命中）＋陰性對照（長照3.0/純描述待官方/場域描述 不誤判，證非恆真）。
  2. 三 gov CS 集合檢查加 `codes.length===N && new Set(codes).size===N` 真鎖。
  3. 設計殘留：outdoor-extension 概念碼＝控制中樞派工明示要求（「另可加 boolean 概念碼」），本輪保留、不擅改模型；單值欄位併用語意列殘留、回報控制中樞裁定後端契約。
- **R2＝通過**。獨立驗證：NFKC+toUpperCase 正確閉合 ga09/GA 09/部分負擔20%/<70；三 CS 實際 definition/display clean；集合鎖獨立反例驗證少/多/重複碼皆 false（真鎖）；outdoor-extension 依派工保留概念碼合理、後端併用契約交控制中樞裁定。遺留一項可用性 Minor：`E1`/`F1`/`GA09x` 理論誤傷（未命中現資料、不構成紅線繞過），未來可加 token 結尾邊界；依 QF-18 Minor 不阻擋、列殘留。（Codex 端 tsc 獨立綠；term/validate 因其環境 tsx EPERM 未重跑，本機已跑綠。）

## 殘留
1. 🔴 GA 給付碼/年度額度/部分負擔/喘息對象資格＝紅線、待官方正本（Wilson；不在本 CS）。
2. 🟡 RespiteServiceSetting↔給付碼 ConceptMap＝待官方碼（屆時出骨架，同 pending 範式）。
3. 🟡 新 CS/VS 待官方 L2。
4. 🟠 outdoor-extension 承載形式（Codex Minor 設計）：現為 CodeSystem 概念碼（控制中樞明示指定）；單值 Code 欄位無法同表 home+旗標，後端欄位契約（Code 單值 vs setting=home + boolean/extension 併用）待控制中樞裁定。

## 下一步
- 模組驗收 Codex 複審通過 → commit → 回報控制中樞新增碼+hash（供後端 respite 模組引用）。
