# 全球 HIS／診所 EHR＋掛號系統市調（ltcs-ng 家族）

> 📌 研究（🔍，read-only，非施工）。2026-11-14 台北。市調分身 11 次搜尋＋1 次 esis 官網抓取。
> ⚠️ 誠實：多數廠商功能/API 聲明來自行銷或第三方顧問 blog（標 [次級]）；標準組織（HL7 FHIR、IHE）與健保署 PDF 為 [主級]。台灣廠商（展望/慧康/鼎新/耀聖）與 esis 細部功能清單網路查不到（見缺口）。
> 🔗 主規格 §6；子系統書 §1（看診大師）、§4（掛號/Call-Me）。

## 0. esis 定位（要對標的模型）
esis 強項＝**中小診所/長照機構的整合後台＋臨床套件，以 LINE 為病患觸點**。ltcs-ng 的醫療擴張＝把 esis 醫療線 FHIR 原生重做。**競爭標竿不是 Epic 等級，是「小診所整合套件＋優秀 LINE 叫號體驗＋乾淨健保合規」**——避免過度工程。

## 1. HIS/EHR 大廠（[次級] 為主）
- **Epic**：Prelude(掛號登錄)／Cadence(排程)／Grand Central(ADT 病床流)／EpicCare(門診)／Bridges(HL7 v2 介面引擎 ADT/ORM/ORU/SIU)。FHIR R4 為現代 API 層＋SMART on FHIR；**寫入受限**（開醫囑/建約需額外授權）。**設計課：登錄/排程/病床流拆成獨立模組＝參考分解。**
- **Oracle Health(Cerner Millennium)**：Ignite API(FHIR R4)＋COI(HL7 v2)；DSTU2 2025/12 退場→R4 強制。**設計課：雙傳輸**（FHIR 給 app/查詢、HL7 v2 給即時事件，別全押 FHIR Subscriptions）。
- **athenahealth**：雙 API 車道——ONC FHIR R4（**多唯讀**）＋專有 REST（**寫入在這**：掛號/報到/建檔）。**關鍵設計課：業界通例＝「FHIR 讀、專有寫」；FHIR 原生做到標準化寫入＝真差異化，但寫入 API 要自己設計。**
- **eClinicalWorks/NextGen/Meditech/Veradigm**：healow 消費者 app（線上預約/提醒/報到）＝美國最接近 Call-Me 的類比；Meditech Patient Connect SMS 減少 no-show。
- **開源（FHIR 原生參考最有用）**：**OpenMRS**（concept dictionary＋encounter 資料模型最乾淨）、**Bahmni**（OpenMRS＋Odoo＋OpenELIS＋PACS＝**最接近 ltcs-ng 目標的開源架構**：診所HIS＋藥局＋檢驗＋掛號組合式）、**OpenEMR**（完整 ONC 認證＋FHIR R4＋SMART＝最完整的認證 FHIR 參考）。

## 2. 掛號／預約／叫號（標準層）
- **IHE ITI Scheduling（FHIR R4）[主級]**：`Schedule`/`Slot`/`Appointment`＋四交易 **Find[ITI-115]→Hold[ITI-116]→Book[ITI-117]→Search[ITI-118]**（`$find`/`$hold`/`$book` 操作）。Slot 產生由 server 自訂。掛號與登錄（PDQm 人口學）**刻意分離**。
- **Appointment↔Encounter 語義 [主級]**：`Appointment`＝行政（計畫）、`Encounter`＝臨床（實際就診）。報到→`Appointment.status=arrived`；**服務開始才建 Encounter**。**走診/急診跳過 Appointment、直接建 Encounter**——台灣診所以走診為主，**encounter-first 必須是合法路徑**。
- **叫號/報到設計 [次級]**：多通道報到（kiosk/QR/遠端 LINE）→單一佇列；排約者 QR 自助填表→Arrived、走診 kiosk→Waiting；**kiosk 處理常規、櫃檯處理例外**。
- **台灣掛號通道 [次級+主級]**：**門診小幫手 Docbot**（LINE OA 聚合多院所診號進度＋近號推播）＝esis Call-Me 直接手足；萬小芳（萬芳×HTC DeepQ）；AlleyPin 1.Talk（LINE OA＋EMR 預約＋叫號＋回診行銷）。**台灣病患通道＝LINE first，非 SMS/app。**

## 3. 功能對照（● 強/◐ 部分/○ 無，[次級] 除非註明）
| 模組 | Epic | Oracle | athena | eCW | Meditech | OpenEMR | Bahmni/OpenMRS | esis 看診大師(目標) |
|---|---|---|---|---|---|---|---|---|
| 登錄/人口學 | ●Prelude | ● | ● | ● | ● | ● | ● | ● |
| ADT/病床流 | ●Grand Central | ● | ◐ | ◐ | ● | ◐ | ◐ | ○(診所低ADT) |
| 排程/掛號 | ●Cadence | ● | ●REST | ●grid | ● | ● | ● | ● |
| 叫號/報到 | ◐ | ◐ | ◐ | ◐healow | ◐ | ◐ | ◐ | ●(Call-Me) |
| 病患通道 | ●MyChart | ● | ●healow | ● | ●SMS | ◐ | ◐ | ●**LINE** |
| 門診文件 | ●EpicCare | ● | ● | ● | ● | ● | ● | ● |
| CPOE/醫囑 | ● | ● | ● | ● | ● | ● | ●(OpenMRS核) | ? |
| 批價/健保申報 | ● | ● | ●US RCM | ● | ● | ● | ●Odoo | ●(TW NHI) |
| FHIR R4 | ● | ●R4強制 | ◐讀為主 | ◐ | ● | ●認證 | ● | **目標:原生** |
| SMART on FHIR | ● | ● | ● | ● | ◐ | ● | ◐ | 目標 |
| 健保 IC/VPN/雲端藥歷 | ○ | ○ | ○ | ○ | ○ | ○ | ○ | **●必備(僅TW)** |

**關鍵讀法：全球大廠都不做台灣健保＝esis 的在地護城河；全球值得抄的差異化＝FHIR 原生寫入＋LINE first 叫號體驗。**

## 4. Top 12 可採設計原則
1. **行政/臨床狀態分離**：Appointment/Slot/Schedule（何時/是否）vs Encounter（實際就診），絕不混用——Epic/IHE/FHIR 最一致的模式。
2. **登錄/排程/病床流拆獨立模組**，排程配 PDQm 人口學服務、別合併。
3. **encounter-first 是合法路徑非例外**（台灣走診為主）。
4. **FHIR 讀、寫入自己設計但要原生**——大廠把寫入丟給專有 API；小診所 greenfield 可把標準化 booking/開醫囑/批價做成差異化，基於 IHE `$find/$hold/$book`。
5. **事件雙傳輸**：FHIR REST+Subscriptions 給 app；HL7 v2/事件匯流排給即時叫號（別只靠 Subscriptions）。
6. **狀態＝一等狀態機**：`Appointment.status`（proposed→booked→arrived→fulfilled/noshow/cancelled）**就是佇列引擎**；kiosk、看板、LINE 推播全由同一狀態轉換驅動＝單一真相源。
7. **多通道報到、單一佇列**（kiosk/QR/LINE→一佇列；常規 kiosk、例外櫃檯）。
8. **LINE first 病患通道**：訂閱進度、近號推播、取消/改約、回診提醒（Call-Me/Docbot/AlleyPin 模式），綁在狀態機輸出。
9. **SMART on FHIR＋OAuth2 最小權限**，寫入 scope 比讀緊、可稽核同意。
10. **認證形狀的資料模型從第一天**（US-Core/TW-Core profile），讓互通/認證是設定非重寫。
11. **組合式子系統非單體**（Bahmni 模型）：診所HIS/藥局/檢驗/掛號獨立服務共用 FHIR store。
12. **健保合規＝可插拔底座非核心邏輯**（IC卡/申報/雲端藥歷/VPN 常變且僅台灣，隔離在 adapter 後，臨床核心保持標準純淨可攜）。

## 5. 最佳設計
**(a) 掛號+叫號+到號通知（Call-Me 對映）**：資源 Schedule/Slot/Appointment/Encounter/Patient/Practitioner/Location。流程＝PDQm 認人(IC卡/查詢)→`$find` 開放 slot→`$hold`→`$book`(status=booked)；走診直接 encounter-first。**叫號狀態機（單一真相＝Appointment.status）**：arrived(報到給號)→in-progress(叫號、建 Encounter)→fulfilled。三個同步消費者：叫號看板、kiosk、**LINE(到 arrived 確認號碼、剩 N 位近號推播、取消改約、回診/慢箋提醒)**。傳輸＝FHIR Subscriptions＋內部事件匯流排（別讓掉線凍結看板）。
**(b) 最小 FHIR 診所核心**：Patient(健保卡 ID+身分證為 identifier 不同 system)→Encounter(服務開始建, class=AMB, 連 Appointment/Practitioner/Location)→Condition(ICD-10)→ServiceRequest/MedicationRequest(醫囑)→Observation/DiagnosticReport(結果, LOINC)→MedicationDispense(藥局)→ChargeItem→Invoice(批價)(+Claim→健保申報 adapter)。**一個 FHIR store 為系統真相；健保 adapter 層翻譯，臨床核心不直接說健保。**

## 6. 台灣健保合規底座 [主級，部分 2021-23 PDF，須確認現行版]
- **三卡認證**：安全模組卡 SAM＋醫事人員卡＋病人健保卡 經健保讀卡機；SAM ID+機構代碼+亂數+簽章為必要上傳欄；operation=正式/預檢/測試。
- **雲端安全模組**：可用一般讀卡機替代專用 NHI 讀卡機，免費申請（VPN 機構授權）。設計兩種讀卡機都支援。
- **健保 VPN（medvpn.nhi.gov.tw）**：卡資料上傳/費用申報/雲端查詢的強制私網通道。
- **就醫資料上傳格式 2.0（就醫識別碼）**：由 1.0 遷移中，做成版本化 adapter。
- **雲端藥歷/健保雲端查詢**（2013→2016 擴充）：就醫點查用藥史+跨院查詢。
- **虛擬健保卡**：手機 QR 5 分鐘有效、SDK 快取 1 小時、下一位自動清。掛號/kiosk 須支援虛擬卡。
- **電子處方箋**：仍試辦；核銷規則在健保署全面上路公告一個月後才生效——Rx 模組設計好但 feature-flag。
- **雲端 HIS 補助範圍**：HIS 核心＝掛號讀卡/診療/醫令/批價/處方箋列印/健保卡上傳/費用申報；提案須為 HIS 核心原廠（線上預約/EMR 可代理串接）。**確認 ltcs-ng 要擁核心才符資格。**

## 7. 缺口（誠實）
🔴 台灣廠商 展望/慧康/鼎新/耀聖 無可用資料（建議查健保署合格雲端 HIS 補助名單）；🔴 esis 看診大師/Call-Me 細部功能須 `dha.esis.com.tw` 實頁確認（本專案已另爬，見子系統書 §1/§4）；🟠 西方大廠多為 blog [次級]（verify FHIR 寫入 scope、DSTU2 EOL）；🔴 叫號看板聲光/標示無最佳實務來源＝原創設計；🟡 健保規格 2021-23 PDF，凍結前拉現行「VPN API 介接說明書」。

## 8. 主要來源
IHE ITI Scheduling https://profiles.ihe.net/ITI/Scheduling/volume-1.html ；FHIR R4 Appointment https://hl7.org/fhir/R4/Appointment.html ；NHI 讀卡/雲端安全模組/補助 PDF（nhi.gov.tw）；門診小幫手 ithome.com.tw/news/118812 ；AlleyPin bnext.com.tw/article/83542；Epic modules、athenaOne FHIR、OpenEMR/Bahmni（見分身原始回傳完整連結）。
