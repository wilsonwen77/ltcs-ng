# 全球長照／居家照顧軟體市調（ltcs-ng 設計融合）

> 📌 **類型**：研究（🔍，read-only，非施工）。產出日期：2026-11-14 台北。市調分身 19 次搜尋、全附出處。
> 🎯 **目的**：把全球同類工具的功能表、設計概念與原則，融合進 ltcs-ng，變成更棒的系統（Wilson 指派）。
> 🧭 **反漂移**：只吸收服務「機構端好用便利真實服務」的原則；功能堆砌、SOTA 炫技、對手有我也要有＝一律拒絕。
> ⚠️ **誠實**：多數功能聲明來自廠商行銷或第三方目錄（內文標註）；表格 ◐/✗ 代表「搜尋可見度」非「確認沒有」，採用前須看 demo 或原始文件。
> 🔗 主規格對應：`SPEC-LTCS-MASTER-v3-20261114.md` §3（意外）、§6（子系統＋融合）。

---

## 1. 市場三分（先定位再看細節）

| 區段 | 代表產品 | 設計 DNA |
|---|---|---|
| **美國急後期臨床 EHR**（SNF/居家健康/安寧，重法規/計費，OASIS/MDS） | PointClickCare、MatrixCare、Netsmart myUnity、HCHB、KanTime、AlayaCare | 深臨床文件、eMAR、法定評估、claims、ONC FHIR、EVV |
| **美國非醫療居家照顧**（私人照護） | WellSky Personal Care(ex-ClearCare)、AxisCare、Smartcare、Alora | 排班/派工、照服員配對、EVV(GPS)、家屬入口、臨床較輕 |
| **英國/歐數位社會照顧紀錄 DSCR** | **Birdie、Nourish、Person Centred(mCare)**、Access Care Planning、Log my Care | 以人為本照護計畫、圖示化現場捕捉、身體圖、意外/保護、PRSB/CQC 對齊、照服員 App UX 最強 |

**對 ltcs-ng 的關鍵洞察**：**英國 DSCR 段＝哲學上最接近**一個 FHIR 原生、以人為本、照服員優先的長照系統（且意外模組 UX 最佳）。美國急後期段＝互通性（FHIR、PACIO）與臨床嚴謹的參考。台灣自身法規（衛福部 CMS 照顧管理評估量表＋強制計費 API 上傳）＝ltcs-ng 必須接上的合規底座。

---

## 2. 功能對照表（✓強/◐部分未驗/✗未見/—不適用）

| 產品 | 評估 | 以人為本計畫 | 排班 | POC/eMAR | **意外** | **身體圖** | 家屬入口 | EVV/GPS | 計費 | 分析 | FHIR/HL7 | 語音/AI |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PointClickCare | ✓MDS | ✓ | ◐ | ✓ | ◐ | ◐ | ◐ | — | ✓ | ✓ | ✓**ONC FHIR R4/US Core** | ◐ |
| MatrixCare | ✓ | ✓ | ✓ | ✓eMAR | ◐ | ◐ | ◐ | ✓ | ✓ | ✓ | ◐ | ✓nVoq 環境 |
| WellSky Personal Care | ◐ | ✓ | ✓ | ✓ | ◐ | ✗ | ✓Family Room | ✓GPS | ✓ | ✓ | ◐ | ✓環境抄寫 |
| Netsmart myUnity | ✓OASIS | ✓ | ✓ | ✓ | ◐ | ✗ | ◐ | ✓ | ✓ | ✓ | ✓Carequality/FHIR | ◐ |
| AlayaCare | ✓OASIS | ✓ | ✓優化 | ✓**離線** | ◐ | ◐ | ◐ | ✓GPS | ✓ | ✓風險預測 | ◐ | ✓✓**AI scribe** |
| HCHB | ✓OASIS | ✓ | ✓智慧排班 | ✓**離線** | ◐ | ✗ | ◐ | ✓ | ✓ | ✓ | ◐ | ✗ |
| KanTime | ✓OASIS | ✓ | ✓技能配 | ✓**離線** | ◐ | ✗ | ◐ | ✓ | ✓ | ◐ | ◐ | ✗ |
| AxisCare | ◐表單 | ✓ | ✓AI配 | ✓ | ◐ | ✗ | ◐ | ✓**地理圍欄** | ✓ | ✓自動報表 | ✗ | ◐ |
| **Birdie** | ✓ | ✓✓目標連動 | ✓ | ✓eMAR(給藥鎖) | ✓✓**流程最佳** | ✓✓意外附圖 | ✓Care Circle | ✓GPS | ✓ | ✓ | ◐ | ◐ |
| **Nourish** | ✓風險量表 | ✓✓ | ✓ | ✓eMAR | ✓✓**NICE/PRSB＋即時追蹤** | ✓✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ✓語音轉文字 |
| **Person Centred(mCare)** | ✓ | ✓✓PRSB About Me | ◐ | ✓✓**圖示化POC** | ◐ | ◐ | ✓ | ◐ | ✗ | ✓ | ◐ | ✗ |
| Access Care Planning | ✓ | ✓ | ✓ | ✓eMAR | ✓連動計畫 | ✓✓**可觸發自動化** | ◐ | ◐ | ✓ | ✓ | ◐ | ✗ |
| Log my Care | ✓ | ✓ | ✓ | ✓eMAR | ✓核心 | ◐ | ✓ | ◐ | ◐ | ✓ | ✗ | ✗ |

---

## 3. Top 14 可採設計原則（排序；融進 ltcs-ng）

1. **圖示化、點選優先的現場捕捉**（mCare）：點圖示而非打字（宣稱省 >1 小時/日）。*為何*：台灣照服員時間緊、現場用手機打中文慢。*做法*：每個點選＝預設模板化 `Observation`/`QuestionnaireResponse`，自由文字選填非必填。
2. **離線優先＋背景同步**（KanTime/HCHB/AlayaCare/Birdie）：裝置先寫、連線補同步。*做法*：本機 write-ahead＋以資源 id＋時間戳無衝突同步；紀錄絕不卡在連線。（對齊我方 `SPEC-offline-edge-node`）
3. **身體圖＝一等公民可連結物件**（Birdie/Nourish/Access）：點傷處→連到意外/計畫/風險評估，可當報表欄位與自動化觸發。*做法*：身體圖標記存成結構化座標＋`BodySite` 碼，可查詢非只圖片。
4. **以人為本、共同製作、目標連動的照護計畫（PRSB「About Me」），不是護理診斷清單堆砌**（Birdie/mCare/PRSB）。*對比*：**NANDA 是護理本位、臨床取向**；長照是社會＋生活照顧、重結果非診斷。*做法*：`CarePlan`→`Goal`→活動＋「About Me」`Questionnaire`；**NANDA 只當護理之家的選用臨床子層**。→ **此點修正我方 G4 NANDA 引擎方向（見 §5）。**
5. **在照顧當下強制完整性、非事後**（Birdie 給藥未登記不得結案；Log my Care 勾選自動生時間戳紀錄）。*做法*：結案 server 端驗證、缺漏 inline 一鍵補。
6. **語音/環境捕捉消滅鍵盤**（WellSky/AlayaCare/nVoq/Nourish/AutomationEdge 電話口述）。*做法*：語音→結構化 `QuestionnaireResponse`，提交前照服員確認（人在迴路）。→ 對接我方語音研究 §4。
7. **例外即時告警＋升級**（Birdie 遲到/漏藥、Nourish 即時事件追蹤）。*做法*：事件驅動告警（漏訪/漏藥/高嚴重度意外）按角色路由＋升級計時器。
8. **內建 EVV/GPS 訪視查核**（WellSky/AxisCare 地理圍欄/AlayaCare/Birdie/KanTime）。*為何*：台灣長照給付與防詐需可驗證服務。*做法*：check-in/out 存地理位置＋時間戳於 `Encounter`/`Appointment`；GPS 不穩需手動＋原因碼 fallback。
9. **風險量表自動計分＋告警**（Nourish：Waterlow/MUST/跌倒）。*做法*：每量表＝計分 `Questionnaire`，跨閾值自動升 `Flag`＋提示計畫複審。對映台灣 CMS 評估量表領域。
10. **家屬入口/照護圈透明**（WellSky Family Room/Birdie Care Circle/Nourish）。*為何*：家屬信任＋減電話；台灣家庭為主要決策者文化契合。*做法*：依同意的唯讀 FHIR 子集＋關鍵事件推播。
11. **標準原生互通（FHIR R4＋US Core＋PACIO），ONC 等級**（PointClickCare/Netsmart）。*為何*：ltcs-ng 的差異化就是 FHIR 原生；**PACIO 是長照專屬路徑**。*做法*：第一天就以 `CarePlan`/`Goal`/`Condition`/`Observation`/`QuestionnaireResponse`/`Encounter` 建模；功能狀態追 PACIO PFE；出台灣在地 IG。
12. **資料捕捉一次、分析自來**（Birdie/Nourish/AxisCare）：跌倒群集分析（按班別/單位）調人力。*做法*：每個 POC 點選自動餵儀表板，不讓照服員輸入兩次。
13. **自動判定法定通報義務**（Access CQC Reg18）：依意外類型/閾值判斷是否/何時須對外通報並預填。*為何*：台灣有自身通報義務、搞錯＝法律風險。
14. **與第一線照服員共同設計**（Log my Care/mCare）：明白與照服員共創者採用率最高。*做法*：圖示集與意外快報先給真實照服員試用再凍結 schema。

---

## 4. 最佳意外模組設計（「快速便利的意外模組」）

**各產品最差異化的一塊，英國 DSCR 明顯領先。** 綜合最佳做法＋建議最小快路徑：

### 最佳做法
- **現場、當下、手機捕捉**（Nourish Safety 直覺現場捕捉；Birdie 照服員 App 直接提報）。
- **結構化、引導式、短流程**（Birdie 記錄步驟：類型→發生什麼→身體圖位置→已採取行動→嚴重度，最少欄位引導順序）。
- **身體圖定位傷處**（點圖、附一張以上、管理者即時看到位置；Access 把身體圖欄位當自動化觸發）。
- **照片＋語音佐證**（Nourish 照片上傳＋語音轉文字）。
- **即時告警＋升級**（管理者即時通知、Nourish 即時事件追蹤；一般模式：N 分鐘未處理自動升級——Birdie 有即時可見但**未見明確升級計時器＝我方可超越的缺口**）。
- **標準化工作流**（Nourish 建於 NICE＋PRSB；英國產品自動標 CQC Reg18 法定通報閾值）。
- **連結非孤島**（意外連到個案計畫/風險評估/身體圖；餵跌倒群集分析）。
- **通報判定引擎**（依類型/嚴重度判是否/何時須對外通報並預填）。

### 建議給 ltcs-ng 的最小快路徑
**設計目標：照服員能在手機上、離線、零打字、30 秒內登記一筆跌倒，同時系統捕捉所有合規所需。**

**一鍵進入→引導 5 欄（全可點、自由文字選填）**：
1. **意外類型**：大圖示格——跌倒/壓傷/用藥錯誤/走失安全/其他（一點）。
2. **身體部位**：點身體圖，存 `BodySite` 碼＋座標（非肢體事件可略）。
3. **嚴重度**：4 級點選（無傷/輕/中/重→對映升級層）。
4. **發生什麼＋已採取行動**：快速標籤 chips（協助就醫/通知家屬/通知護理師）＋選填語音口述→結構化文字；照片附加鈕。
5. **送出**：離線可用、佇列補同步。

**幕後自動（照服員零負擔）**：自動蓋章（誰/時/地GPS/個案/訪視 Encounter/目擊者）；**升級引擎**（嚴重度＋類型→即時通知角色＋**啟動升級計時器**，N 分鐘未確認往上升——超越 Birdie 缺口）；**通報規則**（類型/嚴重度→台灣法定通報義務＋期限＋預填＋「需通報」徽章）；**連結**（意外掛個案計畫＋風險評估；跌倒/壓傷→提示計畫/風險量表複審）；**分析餵入**（跌倒群集/壓瘡趨勢按班別/單位/照服員）。

**FHIR 建模建議（設計機會——無強標準）**：核心＝自訂 **Incident profile** 疊 `Observation`（或 AdverseEvent 式資源），`code`＝類型、`bodySite`、`severity`、`subject`、`encounter`、`performer`、`effectiveDateTime`，衍生 `Flag` 供通報；證據＝`Media`(照片)＋`DocumentReference`(語音稿)；升級/通知＝`Communication`/`Task` 帶狀態追蹤。**意外處理正是現有 FHIR 標準化最弱處→ltcs-ng 做這個能領先同業。**

---

## 5. 對 ltcs-ng 的關鍵結論
1. **最接近典範＝英國 DSCR（Birdie/Nourish/mCare）**：照服員 UX、以人為本計畫、意外處理，直接採用其模式。
2. **互通性優勢＝FHIR 原生於 US Core＋PACIO**（美國大廠只是外掛）＋自擁台灣在地 IG 與強制計費 API 橋。
3. **意外模組＝你的差異化王牌**：沒人有乾淨的 FHIR 原生、30 秒、離線、身體圖驅動、自動升級、自動通報判定的意外流程。**做這個。**
4. **語音/環境＝近期前沿**：WellSky/AlayaCare 正在動；繁中環境抄寫是照服員採用的強槓桿（接語音研究）。
5. **G4 NANDA 要收斂**：NANDA 是護理本位，長照重生活照顧；主路徑走「About Me＋CarePlan/Goal 目標連動」，NANDA 降為護理之家選用子層。
6. **驗證警語**：多數功能聲明為行銷/目錄（內文標註），委身任何單一競品聲明前須 demo 或原始文件確認；台灣本土廠商（常誠 esis 照管家、杏翔）未在英文/中文搜尋浮現，建議直接中文廠商/採購紀錄查找。

## 6. 下一步精讀來源
HL7 PACIO ToC IG；US Core CarePlan；Birdie raise-a-concern；Nourish Safety；PRSB Personalised Care & Support Plan；衛福部照顧管理評估量表；報導者長照資訊系統分析。（完整連結見市調分身原始回傳。）
