# P1 藥品子系統 FHIR 地基 — 施工＋異質複審證據

- Lane: worker-g（FHIR-IG writer，單一寫者域 `packages/fhir-ig/**`）
- Task: ltcs-ng-program-continuous-20261023 / P1 藥品地基（Wilson 核可先建 P1）
- Date: 2026-10-27（台北）
- Risk lane: M（FHIR profile/terminology 結構設計，非金流/正式資料/對外）
- 授權範圍（hub 裁定 A1/B1）：僅設計結構，不做 22 萬筆 ETL；官方碼紅線不捏造。

## 範圍（4 項，hub 確認）
1. 藥品碼 CodeSystem/ValueSet 骨架（健保藥碼為主 system + MedicationCode ValueSet 供綁定）。
2. MedicationStatement.medication 多重編碼槽（健保碼+ATC+RxNorm），extensible 綁 MedicationCode。
3. 外觀/仿單參照（連結型，非存檔本體）：藥品主檔層＝CodeSystem concept.property（valueString 連結）為主；Medication-context extension 保留共存。
4. 官方碼＝紅線不捏造：CodeSystem 先空殼/種子 + 殘留待 ETL。

## 新增/異動清單
### 新增產物（tracked source/artifact）
- `src/generateMedication.ts`（新）：emit 藥品術語產物。
- 6 個 Medication-context extension SD（`structuredefinitions/clinical/extensions/StructureDefinition-ltcs-ext-med-*.json`）：appearance-image/leaflet-pdf/outerbox-pdf(value url)、appearance-color/shape/scoring(value string)，context=Medication。

### 產物（output/，gitignore 不追蹤；本機實測存在）
- `CodeSystem-NHIDrugCode.json`：content=**not-present**、無 concept（健保藥碼官方碼待 ETL、不捏造；殘留於 description）。
- `CodeSystem-TFDALicense.json`：content=**fragment**、10 筆**真實** TFDA 開放資料種子（許可證字號/中英品名/仿單圖/外盒圖），concept.property 以 valueString 承載連結；**無 count**（R4 count=全系統總數，種子未知）。
- `ValueSet-NHIDrugCode.json` / `ValueSet-TFDALicense.json` / `ValueSet-MedicationCode.json`（compose NHIDrugCode+TFDALicense+ATC+RxNorm，extensible 多重編碼）。

### 異動 source
- `src/clinicalProfiles.ts`：LtcsMedicationStatement.medication[x] 綁 MedicationCode(extensible)；新增 Prim "url"；新增 fixedQuantitySystem/patternCodeValue 欄位；SHARED_EXTS +6 med ext；註解清殘響。
- `src/terminologyOps.ts`：新增誠實三態 `validateCodeStatus()`(valid/invalid/**unknown**) 與 `expandDetail()`(complete 旗標)；`validateCode`/`expand` 改薄包裝向下相容；GB-med $lookup/$validate-code/$expand + property 檢查 + fragment 三態斷言 + 對照。
- `src/validate.ts`：ATC/RxNorm allowlist；MULTI_CODING_VS 精確 4-system + **無重複**檢查；count 檢查只在 content=complete；selftest 新增 missing-system 與 duplicate-system 故意違規案。
- `structuredefinitions/clinical/StructureDefinition-LtcsMedicationStatement.json`：medication[x] 加 binding{extensible, MedicationCode}；short/description 更新。
- `VERIFY.md`：count 條件化（僅 complete）；L2 待跑清單補 17 ext + P1 術語。
- `package.json`：build 鏈加 generateMedication.ts。

## self-check（本機，非沙箱）
- `npx tsc --noEmit` → exit 0
- `npm run build` → exit 0（term ALL PASS）
- `npm run validate` → exit 0，42 CS + 49 VS + 87 clinical(70 profile+17 ext) + 28 SP + 4 CM，**PASS 0 structural issue**，unpaired=0
- `npm run validate:selftest` → exit 0，故意違規**全 BLOCKED**（含新 missing-system / duplicate-system）+ 3 陰性對照 CLEAN
- fragment 三態實證：TFDALicense 種子→valid、未列舉→**unknown**（非冒充 invalid）、expandDetail complete=false；NHIDrugCode(not-present) 任意碼→unknown；MedicationCode expand complete=false；對照 ReportType(complete) 非成員→invalid、complete=true
- 產物乾淨：TFDALicense content=fragment 無 count、concept property valueString；無 $residual/$comment/valueUri/type:"uri"

## 異質複審（QF-06/QF-18，Codex 非作者、唯讀）
- R1 大審 → 退修（3 Major：CS property type:"uri" 非 R4、$residual/$comment 非 R4 欄位、fragment+count+expand 語意；2 Minor）
- R2 delta → 退修（1 Major：fragment validateCode/expand API 行為未對；3 Minor：4-system 未拒重複、VERIFY 兩處舊語意、MedicationStatement 舊註解）
- R3 delta → **通過**（1 Major+3 Minor 全實質修復；1 非阻擋文字 Minor=validate.ts 檔頭摘要，已於 R3 後順手補「僅 content=complete」）
- 複審產物路徑：`<scratchpad>/codex-review-laneG-p1med{,-r2,-r3}.out.txt`（唯讀沙箱，Codex 全程未改檔）

## 殘留（🔴/🟡）
1. 🔴 官方碼（健保藥碼全量 22 萬筆、ATC/RxNorm 對應）＝紅線待 ETL（infra/後端），本 lane 僅出骨架+真實種子。
2. 🔴 官方 L2（HL7 validator_cli.jar，需 java，本機無）＝新增 70 profile+17 ext+P1 術語待 Lane-I 容器補跑（既有 62/62 已綠於 2026-10-24）。
3. 🟡 build 日期戳記 churn：`npm run build` 會把所有 SD 的 `date` 重壓今日，造成 ~100 個非 P1 SD 顯示 date-only 修改；本次**不掃入** P1 commit（只提交意圖明確路徑）。建議後續由 hub 裁定：生成器日期決定論修正 或 另開 regen-sync commit。
4. 🟡 外觀/仿單 9120 格式：Lane-I 確認中；目前採連結型（concept.property + Medication ext 共存）。

## 下一步
- 交控制中樞複跑驗證、升綠；協調 Lane-I 補跑官方 L2 覆蓋新 profile+術語。
- 全量 ETL / OCR 地端 / 商用交互作用庫 / Batch7-8 = 紅線待 Wilson，未啟動。
