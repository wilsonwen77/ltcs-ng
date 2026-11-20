# 全球檢驗 LIS＋藥局系統市調（ltcs-ng 家族）

> 📌 研究（🔍，read-only，非施工）。2026-11-14 台北。LIS 8 家＋藥局 5 家＋台灣健保/FHIR 底座。
> 證據標：🟢≥2 獨立/主級 · 🟡 單一/實務者 · 🟠 廠商行銷自稱 · 🔴 缺口。
> ⚠️ 🔴 **常誠 esis 檢驗/藥局大師網路查不到**，台灣部分由 NHI 法規＋TW Core/EMPD FHIR IG 推斷（本專案已另爬 esis 公開頁，見子系統書 §3/§5）。
> 🔗 主規格 §6；子系統書 §3（藥局大師）、§5（檢驗 LIS）。

## A. 檢驗 LIS
### A1 廠商
- **Sunquest(Oracle)**：全流程、method-specific LOINC；自動審核常靠 middleware(Data Innovations)非原生 🟡。
- **Cerner/Oracle PathNet**：Discern Expert 規則引擎自動審核 🟡。
- **Orchard Harvest**：**規則引擎最強**（Order Entry/Patient Match/Split/Routing，可依據點執行）🟠；介面特化（宣稱數千 host 介面）；QC Levey-Jennings+Westgard。UX 評價兩極。
- **SCC SoftLab**：多點集中、規則自動化；報表弱 🟡。
- **LabWare LIMS**：企業級最廣；對外通訊弱 🟡。
- **Epic Beaker**：原生 accession/審核/reflex，單一病歷為賣點；**實務缺口**：單向介面、accession 號未回傳 middleware(Telcor)、LC-MS/MS 需自寫 script——**設計課：雙向 accession/結果對帳是真系統失敗處**。
- **OpenELIS Global（開源 MPL-2.0）**：樣本+結果+RBAC+報表+儀器整合+e-sign+即時儀表板；**原生 HL7 FHIR R4+LOINC、>50 儀器雙向介面＝最清楚的 FHIR 原生開源參考**。
- **SENAITE（開源）**：Plone、add-on 架構；FHIR/LOINC 未確認 🔴。

### A2 LIS 對照
| 產品 | 區段 | 規則/自動審核 | 儀器介面 | FHIR | LOINC | 備註 |
|---|---|---|---|---|---|---|
| Sunquest | 企業 | middleware 🟡 | 廣(宣稱)🟠 | 有限 🟠 | method🟡 | Reportable Results 先驅 |
| Cerner PathNet | 企業 | Discern 🟡 | 廣+middleware | 有(Oracle) | 有 | 綁 Cerner EHR |
| Orchard Harvest | 診所→中 | **最強規則**🟠 | **介面特化**🟠 | 有限 | 有 | 起步/中型 |
| SoftLab | 多點 | 規則 🟡 | 有 | 部分 | 有 | 報表弱 |
| LabWare | 企業/R&D | 高度可設 | 有 | 設定 | 設定 | 最廣；通訊弱 |
| Epic Beaker | Epic 站 | 原生+reflex | 雙向(有缺口) | **FHIR+HL7** | 有 | 單一病歷；介面缺口 |
| **OpenELIS** | 公衛/LMIC | 有 | >50 儀器 | **原生 FHIR R4** | **原生** | **FHIR 原生開源參考** |

### A3 標準層
**ASTM E1381**=傳輸(連線/框架/ACK)、**E1394**=訊息內容(header/order/result)🟢；舊 analyzer 多需 **middleware** 橋接 🟡；POCT 多用 HL7；**CLSI AUTO16(LAW, HL7 v2.5.1)**=現代儀器↔middleware↔LIS 連線、**LIVD**=IVD 結果對映 LOINC 🟡（新機採 LAW+LIVD）；FHIR 鏈＝**ServiceRequest→Observation(每分析物, basedOn order)→DiagnosticReport(群組)** 🟢。

## B. 藥局/調劑
### B1 廠商
- **Epic Willow**（住院/門診/庫存）：調劑+MAR+審核+標籤；**Willow Inventory** 深(多院所庫存/自動結餘/退換/調撥/PO/供應商介面/par/循環盤點)；340B。缺口：報表、ADC/批發整合偏部分 🟡。
- **BD Pyxis vs Omnicell**：自動調劑櫃(ADC)。KLAS 滿意度 Pyxis 持續領先(2025: 84.6 vs 77.5)🟡。Pyxis=條碼驗證/CUBIE 安全格/EMR 整合；Omnicell=ADC+機器人+雲分析 🟠。
- **McKesson EnterpriseRx**：全託管雲 PMS；promise-time 工作流、med sync、Eyecon ADS。藥交互作用在舊版有、現版未確認 🔴。
- **ScriptPro**：**工作流+機器人遙測最強**（追每張 Rx 每操作員步驟、條碼誤掃分析、批次、e-sign、即時 opioid 風險檢查）🟠；機器人 SP-100 ~150 Rx/hr。

### B2 藥局對照
| 產品 | 型 | 調劑 | 庫存 | 交互/安全 | 申報 | 互通 | 亮點 |
|---|---|---|---|---|---|---|---|
| Epic Willow | 院內/門診 PMS | 全+MAR 🟡 | **深**🟡 | EMR CDS 🟡 | US payer | FHIR+HL7 🟡 | 單一病歷;340B |
| BD Pyxis | ADC | 櫃調劑 🟡 | 櫃存 | 條碼 🟡 | — | EMR/PMS 🟡 | KLAS 冠;CUBIE |
| Omnicell | ADC+機器人+雲 | 櫃+機器人 🟠 | 雲分析 🟠 | 條碼 🟡 | — | EMR 🟡 | 廣度/機器人 |
| McKesson EnterpriseRx | 雲零售 PMS | 工作流+ADS 🟡 | 集中 🟠 | 篩檢(待確認)🔴 | US payer | EHR feed 🟠 | 託管;med-sync |
| ScriptPro | 零售+機器人 | **機器人+工作流**🟠 | 有 🟠 | opioid 風險 🟠 | US payer | EHR+POS 🟠 | 每操作員遙測 |

> 美國零售 PMS 都為 US payer/NCPDP SCRIPT 建、**非台灣健保**——申報層不可重用；只有臨床/工作流/安全/庫存模式可移植。

## C. 台灣健保現實（承重層）
- **健保雲端藥歷→NHI MediCloud（健保醫療資訊雲端查詢系統）**：2013 建；醫師/藥師就醫點查病人**近 3 個月**用藥/處方；含**跨院重複用藥主動提醒 Web API（service code 91, `GetMedPrtData`, medcloudws2.nhi.gov.tw）**；需三卡認證，虛擬卡需查詢 token 🟡。
- **藥師績效指標**：MediCloud 查詢率季 KPI(>5/10/15/20%)＋健保卡上傳率>90% 🟡（實務者報、須確認）。
- **藥事照護/居家調劑**：健保居家藍牙調劑；病患/家屬出示醫師處方連結影像供藥局調劑 🟡。
- **管制藥品**：MediCloud/API 處理**未找到** 🔴；食藥署管制藥品管理條例要求獨立記錄/申報→**獨立 ledger 模組**。
- **藥事服務費申報細則**：未找到 🔴，須查 NHI 醫療費用支付標準。

### C★ 決定性發現：台灣官方 FHIR IG 已定義（別自創）
MOHW 已發佈官方 FHIR IG，本專案需要的資源都在：
- **TW Core IG**（臺灣核心實作指引 v1.0.0 STU）：`TWDiagnosticReport`（org+care team+0..* Observation）、`Observation-laboratoryResult-twcore`（檢驗值 profile）、`TWMedicationDispense`（event, status 1..1 必填）🟢。
- **TW EMPD IG**（電子處方箋與調劑）：`MedicationDispense-DS` profile 🟡。
- **iClaim IG**（NTUNHS）：約束 `DiagnosticReport.code` 為 TW 檢驗類別 value set 🟡。
- **全國 LOINC program**：MOHW 建**全國檢驗代碼↔LOINC 對照表**＋FHIR 格式對映平台+API，已與主要 HIS/LIS 完成介接測試。**注意 NHI 檢驗碼↔LOINC 常 1:many**（培養 13007C→63 檢體源；過敏原 30022C→267 LOINC）🟡。
**意涵：別自創 profile，直接衍生 TW Core/TW EMPD；用全國 NHI↔LOINC 對照表；LOINC resolver 設計成 1:many fan-out。**

## D. Top 12 可採設計原則
1. **order→result 全程 FHIR**：ServiceRequest→Observation→DiagnosticReport(檢驗)；MedicationRequest→MedicationDispense(藥局)；**basedOn 連結必填**，每結果/調劑可溯源至醫囑——Beaker/Telcor 就是這裡斷掉。**對帳＝一等功能。**
2. **規則引擎＝可設定、據點感知層**（Orchard/Discern）：前分析(order/match/split/routing)+後分析(auto-verify/reflex/delta)，免 code deploy、按站 scope。
3. **自動審核要明確護欄+陰性對照**：定義釋出演算法、儀器旗標處理、delta check、強制「擋/held」路徑；**每個護欄要故意擋測試**。
4. **標準優先儀器連線**：新機 CLSI AUTO16(LAW)+LIVD、舊機留 ASTM adapter，假設**需 middleware/gateway 層**，別讓 LIS 核心直接綁裝置協定。
5. **LOINC＝語義脊椎＋1:many resolver**：用 MOHW 全國對照表；一 NHI 碼依檢體/方法展多 LOINC；Observation 同存本地碼+LOINC。
6. **單一病歷/統一身分**（Beaker/Willow 優勢）：一病人一縱向紀錄跨檢驗+藥局+ltcs-ng 核心。
7. **健保合規＝底座模組、與臨床核心解耦**（申報/MediCloud 查詢/管制藥 ledger/藥事服務費 獨立 adapter）。
8. **工作流遙測+每操作員可溯**（ScriptPro）：每步/操作員、條碼掃+誤掃分析、e-sign——安全稽核+管制藥監管鏈。
9. **庫存＝深子域**（Willow Inventory）：多點/par/循環盤點/退廢/PO/供應商介面，非扁平數量欄。
10. **預設雙向+對帳介面**：每介面兩向+ACK+狀態對帳，記錄+浮現不符（反覆真實失敗模式）。
11. **結果/調劑經治理 FHIR profile 交付**（衍生 TW Core/TW EMPD）＝原生對接台灣病歷互通。
12. **開源參考驅動、FHIR 原生從第一天**（研讀 OpenELIS）；別把 FHIR 後貼到 v2-only 核心。

## E. 最佳設計
**(a) LIS 接入流程**（對映 esis 檢驗，接 PQ2 醫材閘道家族#5 IVD）：
```
[Analyzer/POCT] ─ ASTM E1381/E1394(舊) | CLSI AUTO16 LAW HL7v2.5.1+LIVD(新)
  → [裝置/檢驗統一閘道 ← PQ2/家族#5]：協定正規化、裝置登錄、QC 捕捉、緩衝+ACK/retry
  → [LIS 核心規則引擎]：前分析 order/accession 對帳(basedOn ServiceRequest)、LOINC resolver(全國表 1:many)、後分析 delta/reflex/auto-verify(+明確 hold)
  → [FHIR 組裝] ServiceRequest→Observation(LOINC, profile Observation-laboratoryResult-twcore)→DiagnosticReport(profile TWDiagnosticReport)
  → [交付] ltcs-ng 核心·NHI 病歷互通/MediCloud·HIE（狀態對帳回 order，不符浮現不默默丟）
```
**(b) 最小社區藥局核心**：
```
[電子處方箋 in](TW EMPD 處方連結影像) → MedicationRequest(intent=order)
  → [調劑]藥交互/重複檢查←查 MediCloud 雲端藥歷(3月, API 91)；管制藥→獨立 ledger(食藥署)；標籤+藥事服務；庫存扣減
  → MedicationDispense(status 1..1, profile TWMedicationDispense/EMPD, basedOn MedicationRequest, whenHandedOver, quantity/daysSupply)
  → [藥歷]病人縱向 MedicationDispense + 上傳/查 MediCloud
  → [申報]健保申報 adapter(NHI 碼, 藥事服務費) — 與臨床 FHIR 核心解耦
```

## F. 缺口（誠實）
🔴 esis/藥局大師、台灣藥局 POS 廠商、管制藥 API、藥事服務費細則 網路查不到，凍結前向廠商+健保署/食藥署取得；🟠 多為行銷/聚合(G2/KLAS 為用戶情緒非結果)；🟡 TW Core/EMPD 為 continuous-build/STU，實作前釘官方發行版；確認台灣病歷互通要 R4 還 R5。

## G. 主要來源
OpenELIS(limswiki)、Epic Beaker(captodayonline 實務)、Orchard(trustradius)、CLSI AUTO16/LAW/LIVD(cdc cliac)、FHIR R4 MedicationRequest(hl7.org)；台灣：NHI MediCloud API 手冊(nhi.gov.tw)、LOINC 國家計畫(cio.com.tw/115061、ithome 176573)、TW Core TWDiagnosticReport/Observation-laboratoryResult/TWMedicationDispense(twcore.mohw.gov.tw)、TW EMPD MedicationDispense-DS(build.fhir.org TWNHIFHIR/empd)。完整連結見分身原始回傳。
