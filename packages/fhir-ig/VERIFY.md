# Lane-G FHIR-IG 驗證邊界與定位（誠實宣告）

> 控制中樞 2026-10-23 裁定。避免 overclaim「完整驗證」。對照：手刻 FHIR 授權→改用 HAPI 成熟層；手刻完整 cardinality→改用官方 validator。

## 兩層驗證（定位清楚）

| 層 | 工具 | 涵蓋 | 狀態 | 證據 |
|---|---|---|---|---|
| L1 結構 smoke-test | `src/validate.ts`（本 lane 手刻 JS） | **抓明顯結構缺漏**：resourceType、選定必填/1..1/1..*、enum 綁定值、canonical URL 一致、CodeSystem.count==concept.length（**僅 content=complete**；fragment/not-present 無 count）、code 唯一、code 穩定(內容雜湊非序號)、CS↔VS 配對（含 multi-coding VS 精確 system 集合、無重複）、CapabilityStatement 已編碼的 cpb-* 不變式 | ✅ 可跑 | `npm run validate` / `validate:selftest` |
| L2 完整 conformance | **官方 HL7 validator（載入全 IG context）** | R4 完整 cardinality/constraint + profile + terminology（R4 + tw.gov.mohw.twcore#1.0.0 + tw.iii.ltc#1.1.0 + SDC + extensions） | 🟡 **部分已跑：62/62 clinical profiles 全 Success、0 errors**（Lane-I 容器 java，2026-10-24 控制中樞轉報 task bmzv9o7c3）；此後成長至 **70 clinical profile + 17 clinical extension(含 6 Medication 外觀/仿單 ext) + P1 藥品術語(NHIDrugCode/TFDALicense/MedicationCode)**，新增者**待 Lane-I 補跑官方 L2**（詳見下方「L2 官方驗證結果」節） | Lane-I L2 run bmzv9o7c3；唯一共通 warning=dom-6(narrative，非 error) |

## 邊界（為何不手刻追完整 cardinality）

- Codex 非作者複審點出：手刻逐欄位檢查屬「同根漏洞」——補一個還有下一個（format→implementation.description→rest.mode→rest.resource.type…），打地鼠無止境。
- 故 L1 **刻意停在 smoke-test 深度**：只保證「沒有明顯結構破洞」，**不宣稱**「通過官方 IG」。
- 完整 conformance 的唯一可信來源＝L2 官方 validator。L1 綠燈 ≠ L2 通過。

## Smoke validator 實例檢查邊界（控制中樞 2026-10-24 裁定；適用全部 IG 驗證：組1/2/A/B 及後續）

`src/terminologyOps.ts` 的 `$validate`（實例層 smoke）**假設輸入為 well-formed FHIR JSON**，只負責驗證「本 IG profile 的約束」：

- 涵蓋：必填基數（min/max）、綁定值域成員（required/vendor VS）、Reference target 型別（相對/絕對 URL/邏輯 identifier）、choice[x] 合法名稱、code/coding/text 存在、extensible 綁定下「宣稱我方 system 的 coding 須為真碼」。
- **不涵蓋（刻意、非缺漏）**：對「任意人造畸形 JSON」的防禦——如欄位型別錯置（字串/數字/null/陣列/物件互換）、巢狀空殼、array-like 偽容器、R4 原始型別 lexical 格式（dateTime/instant 字面）、UCUM 碼真實有效性。
- 理由：Codex 歷輪證明手刻追這些是 VERIFY.md 已載明的「同根漏洞／打地鼠」；畸形輸入與完整型別/lexical 驗證的唯一可信來源＝**L2 官方 HL7 validator（需 java，殘留，Lane-I image）**。
- 紀律：此邊界是**誠實分層**（同 L1/L2），**不得用來放寬判準換綠燈**；凡 smoke 綠燈皆附「≠L2 通過」。發現屬「本 IG profile 約束」的漏驗仍須補；屬「畸形 JSON 防禦」者歸 L2。

## L1 自測紀律（QF-08 故意違規被擋）
- `npm run validate:selftest`：每條 check 有對應「故意違規樣本」須被攔截，另含 CodeSystem、CapabilityStatement 與 ConceptMap 三個「陰性對照」（合法樣本須 0 問題），任一陰性對照被誤判即整體 FAIL。

## 已定案 / 已建
- 自訂資源物理表示 = **Basic+extension**（Wilson 2026-10-23 定案）。6 真 Basic constraint profile + 53 欄位 Extension 定義已建（`structuredefinitions/` + `extensions/`）；28 個 final Basic SearchParameter 已出（`output/searchparameters/`）；CapabilityStatement 已納入 Basic REST 面。

## L2 官方驗證結果（2026-10-24，Lane-I 執行、控制中樞轉報）
- **62/62 clinical profiles 官方 HL7 validator 全 Success、0 errors**（2026-10-24，載入 R4 + twcore#1.0.0 + tw.iii.ltc#1.1.0 + SDC + extensions context）；該 62 張 L1 smoke 升官方層。**此後新增至 70 clinical profile＋17 clinical extension(含 6 Medication 外觀/仿單 ext)＋P1 藥品術語(NHIDrugCode/TFDALicense/MedicationCode)，均待 Lane-I 補跑官方 L2 方可同稱官方層**（新增者目前僅 L1 結構 smoke 綠）。
- 唯一共通 warning＝**dom-6「resource should have narrative」**＝FHIR best-practice（人類可讀 text），**非 conformance error、不阻擋**。控制中樞 2026-10-24 裁示：**接受為低優先殘留、文件化**（見殘留 1）。

## 殘留（🔴/🟡）
1. 🟡 **dom-6 narrative**（low-priority，best-practice 非 error）：目前產生器未為 DomainResource 產 `text.narrative`。全面清除需為所有 emit 的資源（clinical profiles/extensions/CS/VS/Basic/SearchParameter/CapabilityStatement/ConceptMap）加 narrative 產生器＋合法 XHTML（txt-1/txt-2），屬 M（跨多個產生器）且有「把 warning 變 txt-1 error」風險；因非 conformance 必要，列為低優先殘留，待 Wilson/控制中樞指示再做。
2. 🟡 code 型欄位部分為 example/extensible binding；待出正式 ValueSet/官方碼升為 required 並出 ConceptMap。
3. 🔴 官方碼（政府給付/LTC 品質指標/LOINC/藥品/飲食質地/文件類別）＝紅線待政府，屆時出 ConceptMap 實映射。

## 跑法
```bash
cd packages/fhir-ig
npm run validate:selftest   # 故意違規被擋 + 陰性對照
npm run validate            # 真產物 smoke-test，寫 output/validation-report.json
node verify-code-stability.mjs   # code 內容雜湊穩定性
npm run baseline            # 重產/對齊 conformance-baseline（lock 為 SSOT）
```
