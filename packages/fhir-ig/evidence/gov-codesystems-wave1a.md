# Wave1 線A — 機構服務類型 + 人員六類 CodeSystem 施工證據

- Lane: worker-g（單寫者 `packages/fhir-ig/**`）｜Date: 2026-11-03 台北｜Risk: M（非紅線分類碼、無金額）
- 控制中樞派工（Wilson 開跑批准）；依據 SPEC-BASELINE v2.4 §1.5a/§1.5b ＋ GOV-PLANNING-GAP-RESEARCH。
- 生成：加入既有 `VENDOR_TERMINOLOGY`（clinicalProfiles.ts，content=complete 範式，同 AssessmentType）；擴型別支援 `definition`。

## 產出（2 CodeSystem + 2 ValueSet，自動配對）
1. **FacilityServiceType**（§1.5a 機構服務類型法定軸，content=complete count=4）：
   - home 居家式／community 社區式／residential 住宿式／comprehensive 綜合式；每碼含 definition（牽動評鑑分別計分/適用給付碼/人員配置/額度扣抵；綜合式=同機構≥2類型分別計分）。
2. **PersonnelCategory**（§1.5b 長照人員 L0070045 民國115/3/17 六類，content=complete count=6）：
   - care-service／home-service-supervisor／professional-service／care-management／**community-integrated-case-management(新)**／**announced-other(新)**；每碼含 definition＋internal/external-reference 定位註記。
   - **announced-other** definition 標 `pending-official-code`（第六款動態、禁寫死、待官方公告正本）。

## 護欄落實
- 🔴 紅線（禁寫死金額/給付碼）：**全程無任何金額/給付額**。GB-GOV selftest 加「紅線硬掃」——掃 2 CS 的 definition/display 不含金額數字樣式（元/NT$/月額/單價/給付額/額度+數字），PASS=clean。
- 第六類動態 pending-official-code（不臆造官方公告職類）。
- 既有範式：content=complete+count 檢查（validate.ts）、CS↔VS 自動配對（44 CS/51 VS、unpaired=0）、code 穩定、term $validate-code 成員檢查+mutation（bogus/institutional 被擋）。

## ⚠️ 向控制中樞標明（待裁）
- 既有 `ServiceType` CS（home/community/**institutional/mixed**「服務型態」）與新 `FacilityServiceType`（home/community/**residential/comprehensive**）語意相近但碼不同。本軸依 §1.5a 官方四分新建、**未自行合併或改既有 ServiceType**；二者對映/是否棄用 ServiceType＝控制中樞裁定（我標明不自行決定）。

## self-check
- tsc0／build0／validate PASS 0 structural（44 CS/51 VS、unpaired=0）／selftest 全擋+3陰性／term ALL PASS（含 2 新 CS 成員/content/definition/announced-other pending/紅線金額硬掃 clean）。

## 殘留
1. 🟠 人員六類之附件一資格細格/Level II-III 對應/第六款實際公告職類＝待官方正本（Wilson；§1.5b 已標）。
2. 🟠 ServiceType↔FacilityServiceType 對映/棄用＝待控制中樞裁。
3. 🟡 新 2 CS/VS 待納官方 L2。

## 異質複審（QF-18 模組驗收）
- R1（Codex）→ **拒絕（🔴 紅線未過）**：FacilityServiceType definition 含給付碼 **GA09/GA03-04/GA05**（違控制中樞紅線「禁寫死給付碼」）；且我的紅線硬掃只抓金額數字、漏抓給付碼字樣＝假綠；FacilityServiceType selftest 未鎖精確四碼。（PersonnelCategory/ServiceType 處置通過）
- 修（本輪，屬「移除紅線洩漏使其合規」非新增紅線、不需 Wilson）：
  1. FacilityServiceType definition **移除所有 GA 給付碼**，改「牽動適用之喘息/服務給付類別（給付碼對映＝紅線、待官方正本）」；comprehensive 移除「<70」數字改「未達合格門檻（確切門檻＝官方基準）」。
  2. 紅線硬掃**補給付碼 token 偵測**：amt(金額)＋payCode `\b(BA|BB|BD|CA|CB|CC|CD|DA|GA|AA|E|F)\d`＋補助數字；注入「GA09」「月額10020元」mutation 命中、純描述「服務給付類別(待官方)」不誤判。
  3. FacilityServiceType 補**精確四碼集合鎖**（home/community/residential/comprehensive）。
- 新鮮證據：tsc0／build0／validate PASS 0（44 CS/51 VS unpaired=0）／selftest 全擋+3陰性／term ALL PASS（紅線硬掃 clean+GA09 mutation 命中+精確四碼/六類鎖）。
- R2 delta-only 複審：見 scratchpad codex-review-laneG-gov-wave1a-r2。

## 下一步
- R2 delta 複審通過 → commit（明確路徑、禁 -A、排除 date-churn SD）→ 回報控制中樞新增碼+hash＋ServiceType 重疊待裁。
