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
| 人員/角色/督導（04·15·25） | Practitioner、PractitionerRole、Organization（督導關係） | 機構 | 建**機構內部員工**+角色+督導所屬；**長照人員 4 類硬擋**（照顧服務/居家督導/專業服務/照顧管理，更正原「三類」，見 research/LTC-PERSONNEL-CATEGORIES）。**照管師＝外部參照**（照管中心派案、非內部員工）。🟢 後端已建：personnel（建立+4 類硬擋+列表，jest 8/8）＋organization（機構資料，一租戶可多筆、partOf，jest 6/6）＋practitioner-role（人員×機構×角色＋supervisor 延伸欄位；伺服器驗人員/機構/督導角色皆本租戶既有、不得督導自己；督導看團隊/依人員過濾，jest 8/8）。授權仍走每筆租戶標籤、不靠機構階層。**照服員↔個案**服務對應沿用 CareTeam，不重做。前端待批 | M |

### Batch 2 — 個案/住民主檔
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 個案管理/開案（02·12·22）、住民入住 | Patient、RelatedPerson（家屬）、EpisodeOfCare（開案）、Coverage（給付身分） | Batch 1 | 個案建檔+開案+CMS 等級；跨租戶不可見 | M |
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

### Batch 7 — 請款/申報/政府上傳（🔴 高風險）
| 模組群 | 對應 FHIR | 相依 | 驗收 | 風險 |
|---|---|---|---|---|
| 請款單與收據/異動總表（05·16） | Claim、Invoice、ChargeItem | 服務紀錄 | 金額計算、收據產出。🟡 **可申報項目草稿已建**（charge-item：ChargeItem，記給付碼[僅驗格式、不內建捏造碼表]＋服務內容＋次數，病人隔離，jest 7/7；前端草稿頁 vitest 4）。🔴 **刻意未做（紅線）**：金額/費率/部分負擔計算（需官方碼表與費率規則）、Claim 彙總、對外申報上傳——皆停等 Wilson 與官方資料 | **L（金流）** |
| 服務申報/刪除/支審上傳/各縣市上傳（07·18·28） | Task（申報動作）+ Bundle + 政府介接 | 請款、服務紀錄 | 申報檔格式、逾時重送、支審回饋 | **L（對外介接+法規）** |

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
| 評鑑作業（06·19） | Measure + DocumentReference | 全部 | 評鑑指標彙整 | M |
| 打卡/操作記錄/疫苗統計（16） | Observation + AuditEvent | 人員 | 打卡留痕、稽核軌跡 | S |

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
