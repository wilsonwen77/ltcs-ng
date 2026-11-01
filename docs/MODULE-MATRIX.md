# LTCS-NG 模組開發藍圖（MODULE-MATRIX）

> 🔒 **本檔鎖定位置**：`D:\life\ltcs-ng\docs\MODULE-MATRIX.md` ｜ 寫入者：Lane-G（獨佔；不碰他人檔、不改既有檔）
> 📌 類型：**規劃/研究**（非施工，不建 manifest）｜ 產出日期：2026-10-23 台北
> 📚 依據（實測來源）：`D:\life\LTCS-inventory\parsed\all_modules.json`（238 模組）、`06_全系統模組地圖.md`、`10_規範文件_FHIR對齊.md`、`11_系統規劃書_FHIR-first.md`、`infra\ig-packages.lock.json`（lockRev3，8 包）、`SPEC-BASELINE.md`、`docs\PROGRESS.md`
> ⚠️ 本藍圖為**可施工性評估與排序**，非凍結施工意圖；每批真正施工前須依 QF-04 凍結該批 INTENT-SPEC。

## 0. 盤點事實（【實測】`all_modules.json` len=238）

| 子系統 | 模組數 | 主要功能群（code 前綴） |
|---|---|---|
| HomeCare 居家 | 88 | 儀錶板01／個案02／空班排班03／人員角色04／統計報表請款05／評鑑06／申報上傳07／薪資08／機構設定代碼09·1A／打卡其他16 |
| DayCare 日照 | 75 | 儀錶板11／個案12／空班排班13／**交通車14**／人員角色15／統計報表16／薪資17／申報上傳18／機構設定代碼1A |
| LiveCare 住民 | 75 | 儀錶板21／個案22／交班23／**房間床位24**／人員伙食倉儲藥品25／**評估量表報表26·28**／機構設定代碼2A |
| **合計** | **238** | 跨子系統高度重複（個案/排班/人員/報表/申報/薪資/設定）→ 可共用同一 FHIR canonical 模型 |

**關鍵洞察**：三子系統 80% 功能同構（個案、人員、排班、服務紀錄、請款、薪資、設定），差異在領域特性（日照=交通車；住民=床位/伙食/評估量表 36 個）。→ **藍圖以「功能域」而非「子系統」分批**，一次建的 FHIR 資源三子系統共用，大幅降重工。

## 1. 相依分批（Dependency Batches）

> 原則：先建 master/foundation，後建 transaction，最後 aggregation。每批「上游就緒才可開工」。風險等級＝QF-02 S/M/L。

### Batch 0 — 地基（多數已完成，跨 lane）
| 項目 | 對應 FHIR | 相依 | 驗收標準 | 風險 | 狀態 |
|---|---|---|---|---|---|
| Conformance 基線 + IG | lockRev3 8 包 + 30 CS/VS + 6 Basic profile | — | 結構 smoke-test 綠、Codex 複審通過 | L | ✅ Lane-G 完成（結構層）；🔴 官方 validator 待 java |
| 多租戶隔離 | HAPI partition + token.tenant | — | 跨租戶越權被擋 | L | ✅ 其他 lane（真 HAPI 綠） |
| SMART/授權 | SMART v2 scope + fail-closed | — | 病人範圍 403、寫入端 tenant 強制 | L | 🟡 進行中（他 lane） |

### Batch 1 — 主檔/代碼基礎（foundation masters）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 機構基本資料/系統設定（09·1A·2A） | Organization、Location（機構/房間/床位實體層） | Batch 0 | 建租戶機構樹、Location 階層；read/search 綠 | M |
| 代碼表（29 碼表／09 服務項目·國例假日·片語） | **30 CodeSystem + 30 ValueSet**（Lane-G 已產） | Batch 0 | $lookup/$validate-code/$expand 綠 | S ✅已產 |
| 人員/角色/督導（04·15·25） | Practitioner、PractitionerRole、Organization（督導關係） | 機構 | 建**機構內部員工**+角色+督導所屬；**v2.4 六類白名單**（L0070045 民國115/3/17，含 community-integrated-case-management＋announced-other 動態碼＋internal/external 軸＋資格生命週期，見 §1.5b）。照管師預設外部參照。🟢 後端已建：personnel（六類建立/列表＋資格 extensions＋`POST /personnel/:id/lifecycle` 30日內離職/死亡異動，jest 13/13）＋organization（jest 6/6）＋practitioner-role（jest 8/8）。🟢 前端已接：六類選單、狀態與事件日期顯示（personnel 5/5；全量 497）。授權仍走每筆租戶標籤、不靠機構階層；照服員↔個案沿用 CareTeam。排班撤派與政府通報外送待後續 | M |

### Batch 2 — 個案/住民主檔
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 個案管理/開案（02·12·22）、住民入住 | Patient、RelatedPerson（家屬）、EpisodeOfCare（開案）、Coverage（給付身分） | Batch 1 | 個案建檔+開案+CMS 等級；跨租戶不可見。**v2.4 intake 長照3.0 放寬可參數化**（年輕型失智刪50歲/PAC 取消年齡/外籍看護家庭可用社區式；給付數字紅線，**見 §1.5c**）；家屬 RelatedPerson 亦承載照顧者支持（§1.5g） | M |
| 床位指派（24） | **BedAssignment（Basic profile，Lane-G 已產）** + Encounter + Location | Patient、Location | 住民↔床位狀態機；床位狀態 ValueSet 綁定 | M |

### Batch 3 — 評估量表（36 個，住民最重）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| ADL/IADL/SPMSQ/MMSE/壓損/跌倒…（26·28，36 模組） | Questionnaire + QuestionnaireResponse（SDC 3.0.0）、Observation（分數） | Patient | 每量表一份 Questionnaire；填答→分數→CMS 連動 | M（量多、S/M 批次） |
| └ Lane-G canonical 進度（AssessmentType 36 碼：barthel/cms 後端已碼；34 由 B3-1~B3-5 建） | `packages/fhir-ig/src/generateAssessments.ts`→`output/Questionnaire-ltcs-*.json`＋`output/assessment-value-domains.json`（值域 dispatch） | — | **✅ B3-1~B3-5 全 34 完成（commit ecfd904，2026-10-31 控制中樞驗收通過）**：公開 6（iadl 0–8/spmsq 0–10/ad8 0–8/gds15 0–15/eat10 0–40/pain 0–10 結構性值域）＋residual 28（骨架待官方 26·28）；全程零臨床切點、門檻 L 級回 Wilson；常駐護欄＝精確集合鎖＋切點硬掃＋全 display | M（三護欄：公開工具結構性值域／台灣專屬 residual／臨床門檻 residual） |

### Batch 4 — 照護計畫
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 照護計畫/個別化支持計畫（ISP F01-F06）、照顧目標 | CarePlan、Goal、**Task**（backend b4 實作以 Task 取代 ServiceRequest，2026-10-26 對齊）、CareTeam | Patient、評估 | 計畫←評估連動、目標達成追蹤 | M |

### Batch 5 — 排班/派工/交通/交班
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 排班/空班/自動延展（03·13）、派工 | Schedule、Slot、Appointment、**StaffingRuleVersion（Basic，Lane-G 已產）** | 個案、人員 | 排班衝突檢查、人力比規則版本套用 | M |
| 交通車（14，日照） | Encounter + Location + Appointment（交通段） | 排班 | 交通車排班+預設當日個案 | M |
| 交班/事務交班（23，住民） | Communication、Task | 人員、個案 | 交班紀錄留痕。🟢 後端+前端已建。交班內容（handover：Communication＋班別白名單[白/小夜/大夜]＋routine/urgent，jest 6/6）＋交班待辦（handover-task：Task＋建立/列表/推進狀態[requested→completed/cancelled]＋Task.u 權限，jest 6/6）。前端個案詳情頁「交班紀錄」頁含交班＋待辦兩區。**單位交班看板**（跨住民彙整）亦已建：後端 /handovers/board、/handover-tasks/board（只允許 user 層、patient 層 403，jest 併入 16/16）；前端導覽「交班看板」列全機構未完成待辦＋最近交班、可直接標完成（vitest 共 11）| S |

> 住民權益補充：🟢 身體約束紀錄（restraint，Observation 專屬碼）後端+前端已建——約束方式白名單(床欄/肢體/背心/輪椅帶/手套/其他)＋**約束原因必填**＋**家屬同意必填 boolean**＋病人隔離，jest 7/7、前端個案詳情頁入口+登記+清單(未同意標紅) vitest 4。約束屬評鑑必查、權益敏感。殘留：醫囑連動/約束時限/定時監測放鬆。
> 照護品質補充：🟢 跌倒紀錄（fall，Observation 專屬碼）後端+前端已建——地點白名單(床邊/浴廁/走廊/餐廳/活動室/戶外/其他)＋傷害程度(無/輕/重)＋病人隔離，jest 6/6、前端個案詳情頁入口+登記+清單(重傷標紅) vitest 4。屬日常紀錄非法定通報(通報為 L 級另立)。跌倒率為評鑑核心指標。
> 照護品質補充：🟢 壓瘡／傷口（wound，Observation 專屬碼）後端+前端已建——部位白名單(薦骨/足跟/髖/坐骨/手肘/肩胛/後枕/踝/其他)＋NPUAP 分期白名單(1–4/無法分期/深部組織損傷/已癒合)＋病人隔離，jest 6/6、前端個案詳情頁入口+登記+清單(第3期以上標紅) vitest 4。壓瘡發生率為評鑑核心指標。
> 住民健康管理補充：🟢 疫苗接種（immunization，Immunization）後端+前端已建——流感/COVID/肺炎鏈球菌等接種記錄＋completed/not-done(未接種必附原因)＋批號＋病人隔離，jest 6/6、前端個案詳情頁入口+登記+清單 vitest 4。
> 臨床背景補充：🟢 問題清單／診斷（condition，Condition）後端+前端已建——慢性問題/就醫診斷分類白名單＋mild/moderate/severe＋病人隔離，jest 6/6、前端個案詳情頁入口+登記+清單（重度標紅）vitest 4。
> 臨床安全補充：🟢 過敏／不良反應（allergy，AllergyIntolerance）後端+前端已建——藥物/食物/環境/生物製劑分類白名單＋low/high 風險＋病人隔離，jest 6/6、前端個案詳情頁入口+登記+清單（高風險標紅）vitest 4。供給藥五對與伙食忌口把關之依據（自動攔截待後續接線）。

### Batch 6 — 服務紀錄/生理測量/伙食藥品
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 服務紀錄單/活動紀錄/每日紀錄（05·16·26） | Procedure、Observation、DocumentReference | 排班、照護計畫 | 服務執行留痕、可列印紙本。🟢 後端已建（service-record：Procedure＋活動白名單硬擋＋病人隔離，jest 11/11） | M |
| 生理測量/身高體重（05·16·26） | Observation（vital-signs profile） | 個案 | 測量值+趨勢。🟢 後端+前端已建（vital-signs：8 型白名單[收縮壓/舒張壓/脈搏/體溫/呼吸/血氧/體重/血糖]＋LOINC＋UCUM 單位＋**合理值域硬擋**[如體溫 420→400]＋病人隔離，jest 7/7；前端個案詳情頁入口+記錄+清單，vitest 4）。🟢 趨勢圖已建（輕量 SVG 折線、依型別、無第三方套件，純前端 trendByType＋vitest 5） | S |
| 菜單／伙食／倉儲（25，住民） | **InventoryItem（Basic，Lane-G 已產）**、NutritionOrder | 機構 | 庫存量、菜單、飲食醫囑。🟢 飲食醫囑已建（nutrition-order：NutritionOrder＋餐型白名單[普通/糖尿病/軟質/細碎/糊狀/流質/低鹽/低油/腎臟/管灌]＋病人隔離，jest 6/6；前端個案詳情頁入口+開立+清單，vitest 4）。倉儲 InventoryItem/菜單排程待批 | M |
| 在用藥／用藥史 | MedicationStatement | Patient、官方藥品主檔 | 建立「病人目前／曾使用什麼藥」；不代表醫囑或已給藥 | M |
| 開藥／用藥護理 | MedicationRequest | Patient、官方藥品主檔、Practitioner | **長照開藥分兩層**（見 research/MEDICATION-ORDERING-LTC）：**Tier1 用藥護理**（護理/藥師開指示藥/常備藥，非醫師處方；🟢 後端+前端已建，careType=nursing/pharmacist-care）；**Tier2 醫師 HCA 簽章處方**（保留，需電子簽核+醫事卡，L 級紅線，未做）。目前無診所系統介接 | M（Tier1）／L（Tier2 簽章） |
| eMAR 實際給藥 | MedicationAdministration | MedicationRequest、Patient、Practitioner | 留下何時、誰、實際給了什麼。🟢 後端核心已建（medication-administration：綁醫囑＋伺服器驗五對之「對人+對藥」不符即擋＋not-done 必附原因，jest 7/7）。增強待批：掃碼五對、電子簽核（臨床簽章未開發）、管制藥交班盤點 | L（用藥安全） |

> 📋 補錄 4 模組（已 commit+自測；2026-11-01 Codex 非作者複驗通過）。皆 Observation 專屬碼、M 級、含冪等+病人隔離+白名單硬擋、唯讀無金流：
> - 🟢 **排泄照護紀錄（elimination）**：Observation 專屬碼 `elimination-record`；種類＋性狀（Bristol 精神）＋continent/incontinent 白名單；jest 9。全量測試通過。
> - 🟢 **水分攝取（fluid-intake）**：Observation `fluid-intake-record`；valueQuantity mL（UCUM）＋攝取途徑白名單；jest 8。全量測試通過。
> - 🟢 **血糖監測（glucose）**：Observation `glucose-record`；valueQuantity mg/dL＋量測時機白名單；jest 8；另修正不得混入 vital-signs 清單，新增回歸測試。全量測試通過。
> - 🟢 **翻身擺位/壓瘡預防（reposition）**：Observation `reposition-record`；姿勢＋壓點皮膚檢查白名單；jest 8。壓瘡預防核心紀錄。全量測試通過。

### Batch 7 — 請款/申報/政府上傳（🔴 高風險）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 請款單與收據/異動總表（05·16） | Claim、Invoice、ChargeItem | 服務紀錄 | 金額計算、收據產出。🟡 **可申報項目草稿已建**（charge-item：ChargeItem，記給付碼[僅驗格式、不內建捏造碼表]＋服務內容＋次數，病人隔離，jest 7/7；前端草稿頁 vitest 4）。🔴 **刻意未做（紅線）**：金額/費率/部分負擔計算（需官方碼表與費率規則）、Claim 彙總、對外申報上傳——皆停等 Wilson 與官方資料。**v2.4 四包錢計價引擎（B/C/DA/E/F/GA/AA，BD03≠DA 陷阱、四包不得流用、CMS2-8月額、外籍30%、effectiveFrom/To）：🟡 資料模型可先備／🔴 金額全紅線，見 §1.5d** | **L（金流）** |
| 服務申報/刪除/支審上傳/各縣市上傳（07·18·28） | Task（申報動作）+ Bundle + 政府介接 | 請款、服務紀錄 | 申報檔格式、逾時重送、支審回饋。**v2.4：支審 API v2.2.1（2024/5）恐已改版、開發前抓現行版次；全紅線，見 §1.5e** | **L（對外介接+法規）** |

### Batch 8 — 薪資/意外通報/品質上傳（🔴 高風險）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 員工薪資/A碼清冊/抽成/加班（08·17） | **PayrollRun（Basic，Lane-G 已產）**（⚠️計算邏輯不由定義驗證） | 人員、服務紀錄 | 薪資批次狀態機；計算正確性另測 | **L（金流）** |
| 意外事件/通報義務 | **Incident + NotificationObligation（Basic，Lane-G 已產）** | 個案、人員 | 事件→法定通報期限→告警升級（durable scheduler） | **L（生命安全+法規）** |
| 品質提升資料上傳（28，住民 F01-F18） | Task + DocumentReference + 政府介接 | 評估、計畫 | 品質指標上傳 | **L（對外）** |

### Batch 9 — 統計/報表/儀錶板/評鑑（aggregation，多數唯讀）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 各式統計表/儀錶板（01·11·21·05·16·26） | Measure、MeasureReport、$everything、分析副本（讀寫分離） | 全部交易資料 | 指標計算、報表匯出、分析延遲可控 | M（讀多） |
| 評鑑作業（06·19） | Measure + DocumentReference | 全部 | 評鑑指標彙整。**v2.4：四大項（經營管理/專業照護/安全環境[居家式免]/個案權益）、滿分100合格70、多服務類型分別計分任一<70整機構不合格；🟢 自評骨架可做／🟠 配分官方，見 §1.5f（接服務類型軸 §1.5a）** | M |
| 打卡/操作記錄/疫苗統計（16） | Observation + AuditEvent | 人員 | 打卡留痕、稽核軌跡 | S |

> 📋 補錄 3 統計/儀表板模組（已 commit+自測；2026-11-01 Codex 非作者複驗通過）。皆唯讀、不觸金流：
> - 🟢 **照護總覽彙總（dashboard）**：唯讀 `GET /dashboard/summary`，取 3 專屬碼近 7 日彙總；**patient 層 403**（跨住民彙整限 user/system 層）；不觸金流。全量測試通過。
> - 🟢 **跌倒率月統計（fall-stats）**：唯讀、月統計、無金額（原始功能 commit 3f57611；fail-safe 測試補強 commit 3ad8631）；`batch9-rate-indicators.spec.ts` 覆蓋月份、patient deny、租戶隔離與非法值排除。全量測試通過。
> - 🟢 **壓瘡率月統計（wound-stats）**：唯讀、月統計、無金額（原始功能 commit 3f57611；fail-safe 測試補強 commit 3ad8631）；`batch9-rate-indicators.spec.ts` 覆蓋月份、patient deny、租戶隔離與非法值排除。全量測試通過。

## 1.5 政府規劃法定軸與缺口折入（v2.4，2026-11-01）

> 依據：`SPEC-BASELINE.md` v2.4 §變動 ＋ `docs/research/GOV-PLANNING-GAP-RESEARCH-20261101.md`（4 條平行研究、官方來源、生效日鎖定）。皆政府法定要求、對齊北極星「機構端好用便利真實服務」。Wilson 已批准折入（規劃，非施工）。
> **生效日為一等公民**：所有法定模型帶 `effectiveFrom`/`effectiveTo`、以「服務發生日」選版本。四切換點：**114/9/1**（給付辦法多數＋長照3.0 一階）、**115/1/1**（BA08/09/09a＋第10條；住宿補助追溯此日）、**115/3/17**（人員辦法 L0070045＝六類；附件一即日）、**115/7/1**（人員程序條文認證/繼教/登錄＋智慧輔具租賃＋長照3.0 三階）。
> 標記：🔴＝紅線（金額/碼表/對外申報/官方配分，須官方正本＋Wilson，禁自估/寫死）；🟢/🟡＝非紅線（記錄/結構骨架可凍結子批開工）；🟠＝須官方正本鎖定之細節（非擋開工、但該格值待補）。

### 1.5a 新資料軸：機構服務類型三分（缺口 6｜非紅線、高優先、牽動多模組）
- **`facility-service-type` enum＝獨立資料軸**：`home`(居家式)／`community`(社區式)／`residential`(住宿式)／`comprehensive`(綜合式)。
- 牽動下游：評鑑計分邏輯（分別計分）、適用給付碼（居家喘息 GA09／日照 GA03-04／機構 GA05）、人員配置檢核、額度扣抵。
- **綜合式＝同機構 ≥2 類型**，須能分別計分。🟢 enum 軸可立即凍結子批（純結構、無金流）。
- 🟢 前後端已接 Organization `serviceTypes`：基礎類型至少一個且不得重複；兩種以上自動寫入 `comprehensive` 標記；非法／空陣列 fail-closed 400。`/org-roles` 已可複選與顯示 canonical extensions；前端 organization 測試 6/6、後端 8/8。尚未把此軸接到評鑑配分、給付碼、人員配置或額度計算。

### 1.5b 人員六類更正（缺口 1｜Batch 1 人員列；非紅線白名單＋記錄骨架）
- **更正**：長照人員辦法 L0070045（**115/3/17**）＝**六類**，現行 `personnel.contract.ts` 白名單只 4 類＝過時（註解「官方4類」事實錯誤）。
- 六碼（CodeSystem 補）：`care-service`(照顧服務)／`home-service-supervisor`(居家服務督導)／`professional-service`(專業服務)／`care-management`(照顧管理)／**`community-integrated-case-management`**(社區整合型個管／A 單位)／**`announced-other`**(其他經中央公告)。
- 🟢 第1–4 類硬擋；**第6類設計為動態 `pending-official-code`、禁寫死**。
- Practitioner 加 `employmentRelation: internal | external-reference`（1–3 internal、4 external-reference、5 預設 external-reference 可覆寫、6 未定）。
- 資格生命週期（Practitioner.qualification + extension，**非紅線記錄骨架**）：認證證號、認證生效/屆滿（**6年**）、繼續教育積分（**每6年≥120點**；外國人機構看護每年≥20點）、登錄單位（**以一處為限**）、更新窗口（屆至**前6個月內**）、離職/死亡30日內異動。
- 🟠 待官方正本（Wilson）：附件一各類學歷/年資/證照細格、Level II/III 對應（法源僅明「共同訓練＝Level I」，II/III 無明確法源勿硬寫）、第6類實際公告職類、第5類對本機構 internal/external 預設（視是否自營 A 單位＝產品定位）。

### 1.5c 長照3.0 新制（缺口 3｜Batch 2 intake 可參數化；給付數字紅線）
- 🟢 intake 放寬（參數化、以生效日選版本）：年輕型失智**刪 50 歲年齡限**（仍須等級評估）、PAC**取消年齡限**、外籍看護家庭**仍可用社區式**（intake 不得因已聘外籍看護直接擋社區式）。
- 🔴 給付數字紅線（禁自估）：住宿式補助中重度月最高 1.5萬/年 18萬·**追溯 2026/1/1**·取消排富·按月認列；交通一般區每趟 115 元；智慧輔具全租賃 3年6萬（2026/7）；論人計酬(1醫:80住民，新支付標準未公告)、夜間照顧/臨時住宿床位（無統一給付碼）。

### 1.5d 四包錢計價引擎（缺口 2｜Batch 7；🟡 資料模型可備／🔴 金額全紅線）
- 四包→碼別：①照顧及專業 **B**(BA居家/BB社區日照托顧/BD社區交通)+**C**(CA-CD 專業)、②交通接送 **DA**、③輔具及無障礙 **E**(輔具)+**F**(無障礙)、④喘息 **GA**；附 **AA**(免部分負擔、**不扣額度**)。給付辦法 L0070059。
- **🔴🔴 陷阱**：**BD03 社區式交通（第1包）≠ DA 交通接送（第2包）**，額度分開、**四包不得流用**（第7條）。
- 🟡 可先備資料模型（規則明確、等官方碼表填值）：四包額度帳（各一本、各自週期歸零、不得流用）、論件扣額引擎（數量×單價→先扣額度→超額100%自費→戶別自付）、戶別部分負擔（一般16%/中低收5%/低收0%）、**外籍看護家庭 30%**（僅第1包、限非 BA 碼）、互斥/接續（喘息不得與 B/C/D 同時段重疊、可接續）、單位/每日上限、`effectiveFrom`/`effectiveTo`＋追溯重算。骨架：`ChargeItem`／`ChargePrice`／`QuotaRule`／`CopayRule`／`ForeignCaregiverRule`（見 research §2）。
- 🔴 全紅線（禁自估、須官方附表正本＋Wilson）：所有碼表單價與名稱、CMS 2–8級月額度（10,020～36,180）、交通分區價、喘息年度上限（32,340/48,510）、輔具額度（傳統4萬/智慧6萬二擇一）、原民離島價差、部分負擔比率、BA08/09/09a 與智慧輔具新碼內容。

### 1.5e 政府申報介接（缺口 4｜Batch 7；🔴 全紅線）
- 支付審核系統（照管平台）API 規格最新可查＝**v2.2.1（113/05/09＝2024-05-09）**。🔴 **此為 2024/5 版、驗證截止已過；長照3.0 多項 2026 新制上路、規格極可能已改版→正式開發前務必抓衛福部/1966 現行版次，禁假設 2.2.1 為終版。**
- 申報流程：上傳→電腦檢核(退件原因碼)→自我修正重送→縣市審核→核撥對帳；安全原則＝完整性/來源辨識/不可重複/不可否認；未如期申報→暫停照會新案。全屬 🔴 對外介接+法規，須 Wilson＋官方正本。

### 1.5f 機構評鑑結構（缺口 5｜Batch 9；🟢 自評骨架可做／🟠 配分官方）
- 四大項：①經營管理效能 ②專業照護品質 ③**安全環境設備（居家式服務類得免/不適用）** ④個案權益保障。
- 計分：滿分100、合格70（<70 不合格）；**多服務類型分別計分、任一服務類型 <70 整機構即不合格**（證實服務類型須可分別計分，接 §1.5a）。每4年一次；住宿式=中央評鑑、社區/居家式=地方評鑑。
- 🟢 非紅線記錄骨架可做：自評表（服務類型軸→大項→題項→自評達成/分數→證據附件）。🟠 官方各大項題數/配分數字須鎖官方基準正本（PDF 影像層待解析）。

### 1.5g 喘息／輔具／照顧者三模組（缺口 7｜🟢 記錄骨架可做／🔴 計價紅線）
- **喘息（第4包 GA 碼）**：GA03 日照全日／GA04 半日／GA05 機構住宿／GA06 小規模夜間／GA07 巷弄／GA09 居家（2小時1組、單日上限10小時；114/9/1 起居家喘息延伸安全戶外）。對象：失能2級以上且家屬照顧逾1個月、已入住機構不給付。🟢 記錄骨架（服務類型/GA碼/單位/排程/戶外旗標）；🔴 金額/年度額度/部分負擔。
- **輔具（第3包 E/F 碼）**：第一組傳統 4萬/3年；第二組智慧租賃 6萬/3年（含無障礙2萬、115/7/1 起、**與第一組二擇一、3年週期互斥狀態機**、首批17件四大類）。🟢 登記骨架（組別/品項/評估報告/3年週期/二擇一狀態機）；🔴 額度/核銷/部分負擔。
- **家庭照顧者支持**：八大服務（個管/照顧技巧訓練/居家指導/紓壓喘息/支持團體/心理協談/臨時替代/電話關懷）；專線 0800-507272（≠1966）。🟢 **照顧者＝RelatedPerson 綁個案**＋支持服務記錄骨架；🔴 臨時替代若連動喘息給付則連帶紅線。

### 1.5h 紅線 vs 非紅線總表（子批開工優先序）
| 缺口 | 🟢/🟡 可先做（非紅線骨架；可凍結子批） | 🔴 紅線（須 Wilson＋官方正本） |
|---|---|---|
| 1 人員六類 | 白名單補2類、六碼 CodeSystem、internal/external 軸、資格生命週期欄位 | 附件一細格、Level II/III 對應、第6類公告清單 |
| 2 四包計價 | 四包額度帳、論件扣額、戶別自付、外籍30%、互斥、effectiveFrom/To 模型 | 所有碼表單價/額度/部分負擔/原民離島價差 |
| 3 長照3.0 | intake 放寬（年輕型失智/PAC/外籍可社區式）參數化 | 住宿補助18萬/按月、論人計酬、夜間床位、輔具租賃數字 |
| 4 申報介接 | （資料模型可構思） | 全紅線：支審 API 現行版次、申報檔格式、對外上傳 |
| 5 評鑑 | 自評表/題項/證據包結構、服務類型分別計分 | 官方各大項配分數字 |
| 6 服務類型三分 | `facility-service-type` enum 軸＋下游影響 | —（純結構、無紅線） |
| 7 喘息/輔具/照顧者 | 排程/登記/照顧者 RelatedPerson 記錄骨架、3年二擇一狀態機 | GA碼給付額、輔具額度、二擇一扣抵 |

## 2. 每日可推進量估算（【估算】，附假設與理由）

> ⚠️ 全為**估算非實測**；LTCS-NG 尚無每模組實作節拍的歷史量測。待前 2-3 批實作後以實績回歸校正。

**假設**：
- 工作法＝切割模組，Cursor 建 M/L 碼於 worktree、Claude 控制+審、Codex 異質複審（WORK-MODES）。
- 同構模組一次建 FHIR 資源三子系統共用 → 以「功能域」計，非 238 個別計（實際約 **40-50 個功能域**）。
- 並行假設：Batch 內「不碰同檔」的域可並行（單一寫入者 QF-05）；跨 Batch 須序列（相依）。
- 每功能域含：FHIR profile/SearchParameter + BFF 端點 + 前端 CRUD + 對抗測試 + Codex 複審一輪。

**估算節拍**：
| 風險 | 單一功能域估時 | 理由 |
|---|---|---|
| S | 0.3-0.5 日 | 讀多、無金流/法規、模式可複用 |
| M | 1-2 日 | CRUD+狀態機+測試+一輪複審 |
| L | 3-5 日 | 金流/法規/對外，需擴凍結意圖+完整 manifest+異質審+紅線確認 |

**粗估總量**：40-50 功能域 → S≈12、M≈25、L≈8（金流/申報/薪資/通報/品質上傳）。
- 序列關鍵路徑（Batch 0→9，含 L）：**估約 10-14 週**（單線）。
- 2-3 域並行（同 Batch 內無檔衝突）：**估約 6-9 週**，省約 35-40%（估算，待實績校正）。
- 瓶頸＝Batch 7/8 的 L 級（金流+對外+法規），不可壓縮、須 Wilson 紅線逐案確認。

## 3. TW LTC IG 綁定具體步驟（【實測】lockRev3 已鎖 8 包）

**已鎖定（`infra/ig-packages.lock.json` lockRev3，integrity.verified=true）**：
`hl7.fhir.r4.core#4.0.1`、`hl7.terminology.r4#7.4.0`、`tw.gov.mohw.twcore#1.0.0`、`tw.iii.ltc#1.1.0`、`hl7.fhir.uv.extensions.r4#5.3.0`、`hl7.fhir.uv.sdc#3.0.0`、`hl7.fhir.uv.ips#1.1.0`、`fhir.dicom`。

**套用步驟**：
1. **載入 IG 到 HAPI**（`infra/load-ig.md` 方法 A/C）：7 包 registry 直載、`tw.iii.ltc#1.1.0` 必走本機 tarball（公開 registry 回 404；本機 tarball sha256=`6c6598da…842` 已實測）。屬 L 級 infra 設定變更，需備份+重啟+重驗。
2. **臨床資源綁 profile**：Patient/Observation/CarePlan/Questionnaire 等綁 `tw.gov.mohw.twcore` + `tw.iii.ltc` 的 StructureDefinition；評估量表綁 SDC。
3. **自家非臨床資源**：已採 **Basic+extension**（Wilson 2026-10-23 定案）——6 Basic profile + 53 Extension（Lane-G 已產），不綁 TW LTC IG（TW IG 無對應）。
4. **代碼對映**：在地碼（Lane-G 的 30 CS/VS）→ 政府碼以 ConceptMap 對映（規範文件 §4）；CMS/服務碼/給付碼最終綁 TW LTC IG 官方 ValueSet。
5. **驗證**：載 IG 後跑**官方 `validator_cli.jar`**（需 java）對臨床資源做 profile+terminology 驗證＝完整 conformance 層（目前 Lane-G 只做結構 smoke-test，官方層列殘留待 Lane-I 容器 java image）。
6. **conformance 基線對齊**：每次 lock 變更，Lane-G 的 `conformance-baseline.json` 須回來對齊（lockRev 鏡射+dependsOn 交叉驗證）。

## 4. 需擴凍結意圖才可施工的模組（QF-04，🔴）

> 以下屬 L 級（金流/法規/對外/生命安全/schema），**每案施工前須擴 INTENT-SPEC（goal/acceptance/non-goals/stop/risk/owner/exact targets）並經 Wilson 紅線確認**，不可用一般 M 流程直接開工：

| 模組域 | 紅線性質 | 擴意圖重點 |
|---|---|---|
| 請款單/收據/ChargeItem（Batch 7） | 金流 | 金額計算正確性、不可竄改、收據法遵 |
| 服務申報/支審/各縣市上傳（Batch 7） | 對外介接+法規 | 政府介接契約、逾時重送冪等、申報檔格式凍結 |
| 員工薪資/抽成/加班（Batch 8） | 金流 | 計算邏輯另立契約（Basic 定義不驗計算）、個資 |
| 意外事件/通報義務（Batch 8） | 生命安全+法規 | durable scheduler+outbox+告警升級、法定期限不可漏 |
| 品質提升上傳 F01-F18（Batch 8） | 對外 | 品質指標定義、上傳格式 |
| 多租戶/授權/schema 任何變更（跨 Batch） | 安全+schema | 越權攻防、遷移契約 |
| 載 IG + 改 HAPI compose（Batch 0 延伸） | infra L | 備份+重啟+重驗、不影響同機容器 |

其餘 S/M 模組（主檔、個案、排班、服務紀錄、統計報表）走一般 QF M 流程（凍結該批 scoped intent + 批次測試 + 一輪複審）即可。

## 5. 可施工性評估（結論）

- **🟢 可立即施工**：Batch 1-2（主檔/代碼/人員/個案）——地基已備、FHIR 映射清楚、風險 S/M、Lane-G 代碼表+Location/Basic 已產。
- **🟡 條件就緒**：Batch 3-6（評估/計畫/排班/服務紀錄）——須 Batch 1-2 先成，SDC 量表工多但同構可批次。
- **🔴 須先擴凍結意圖+紅線**：Batch 7-8（請款/申報/薪資/通報/品質上傳）——金流+法規+對外+生命安全，不可直接開工。
- **🔴 跨批殘留**：官方 validator 完整驗證待 Lane-I 容器 java image；多租戶細粒度授權仍深水區（他 lane）。

**建議起手**：Batch 1（機構+代碼+人員）並行 2-3 域 → Batch 2（個案+床位）→ 其餘按 DAG。L 級集中於後段，預留 Wilson 紅線確認時間。

**不確定性/反面立場**：
- 每日量為**估算**，未經 LTCS-NG 實績校正；前 3 批後必回歸修正。
- 238→40-50 功能域的收斂假設，依賴「三子系統同構可共用 FHIR 資源」成立；若子系統欄位差異過大（如日照交通、住民評估量表），部分域須拆分、量會上修。
- eMAR（給藥閉環）、家屬 App 代理授權模型為既知缺口（Codex M-03/M-04），未納入本批次，須另立。

## 6. 原始採樣差異基線（2026-11-01）

逐筆 238 模組的唯一對照表已落在 `docs/evidence/original-parity-baseline-20261101.md`，來源是 `D:/life/LTCS-inventory/parsed/all_modules.json`。本表以保守規則標示：找到現行入口或 backend domain 只能算「部分完成」；找不到對應證據是「未開始」；申報、金流、薪資、政府上傳與通報一律「紅線待裁」。

基線實測：原始 238 模組（HomeCare 88／DayCare 75／LiveCare 75）；現行前端頁面檔 46、Route 宣告 47、backend domain 51。後續每列必須補 UI、API、FHIR、權限、去敏、錯誤、測試與整合證據，才可升級為完成；不得把頁面存在或單元測試通過當成端到端交付。
