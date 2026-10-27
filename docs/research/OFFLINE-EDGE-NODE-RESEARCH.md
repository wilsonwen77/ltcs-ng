# 📚 離線地端節點（機構端）架構研究（供 SPEC 索引）

> 建立：2026-10-27 台北 ｜ 類型：研究記錄（非施工）｜ 維護：控制中樞
> 需求（Wilson 2026-10-27）：每客戶機構裝一台地端主機，斷網時仍能繼續服務長照作業；地端也做處方箋 OCR 分流中央；手機連到該機構地端主機由它辨識。附客戶端電腦規格（CPU/RAM/網路頻寬）。

---

## E1. 現成醫療開源案例（最相關）
| 系統 | 離線模式 | 同步 | 成熟度 | 對我們 |
|---|---|---|---|---|
| **Tamanu**（Beyond Essential） | Desktop App 全功能全資料離線、撐斷網數分鐘~數週 | 連線恢復與中央 server 同步、2.0 換新 sync 引擎 | 太平洋多國**國家級醫院**（Nauru/Palau）facility 級離線 | 🥇**最對標「每機構一台地端、斷網續用」**，比自建省力 |
| Bahmni Connect/OpenMRS | 單機離線（註冊/看子集病歷/記錄） | 可後續同步、EIP dbsync | 50+ 國 | ⚠️ Bahmni Connect 是**單機**離線、不適合機構內多台裝置分工 |
| OpenSRP FHIR Core | Android＋HAPI＋Google Android FHIR SDK、設計即離線 | 與 FHIR 後端同步 | 行動端 | 行動端設計參考 |
| **本地 HAPI FHIR** | 純地端部署（Java＋PostgreSQL） | FHIR Bulk Data/Subscriptions | 企業醫療廣用 | ✅**我們已有 HAPI custom image→可當機構地端 FHIR store** |

## E2. 離線優先架構
- 本機資料庫當「唯一事實來源」處理操作、同步降為背景對帳＝反應速度與網路脫鉤。
- 常見：PouchDB(本地)↔CouchDB(中央) 雙向複製、增量 checkpoint；或本地 HAPI。
- store-and-forward＝本地先寫、恢復連線再送。

## E3. 同步與衝突（多機構地端→中央）
- **FHIR ETag 樂觀鎖**（🥇醫療首選）：每筆資料版本指紋，寫回帶 If-Match，版本不符回 **412 Precondition Failed**＝擋覆蓋。
- 避免 **last-write-wins**（會默默丟病歷資料）。
- CRDT 自動合併但實作成本高。
- 跨系統即使都用 ETag 仍可能 stale-write＝需設計＋測試。

## E4. 地端 OCR 分流（對應需求）
- 三段式本地流水線：前處理→辨識→後處理，整段地端跑（CPU/NPU）、不靠雲＝PII 不出機構。
- **信心值分層路由**：高信心自動採用、中段非同步快審、低信心送人工/雲端覆核；**逐欄位設不同門檻**（關鍵欄位如藥名/劑量設高）；用業務規則驗證（非只看信心）。
- 手寫處方箋最難（某研究微調最佳 82%、作者稱「不可部署」）→低信心覆核必要。

## E5. 地端主機硬體規格
| 等級 | CPU | RAM | 儲存 | OCR | 成本【查得/估算】 |
|---|---|---|---|---|---|
| 入門 appliance | Intel N100/N97 | 8-16GB | 單 M.2 | CPU 輕量 | 低（N100 滿載 <15W） |
| **標準工業 mini-PC（推薦起點）** | Ryzen 8840U 等 | **16-32GB**（最高 96GB） | OS/資料分離雙碟 | CPU 或 +NPU | 約 **US$1,870-2,394** |
| 伺服器級邊緣（高吞吐手寫 OCR） | Xeon 20 核 | 64GB | 多槽 | **+NVIDIA T4 16GB（約+US$500）** | 主機~US$803+T4 |
- 選型：RAM 16GB 舒適基線、資料庫+本地 AI 建議 32GB+；OS 與資料/備份分碟。
- **我們情境（本地 App+本地 DB+CPU OCR）→ 工業 mini-PC 16-32GB 起步**；高吞吐手寫 OCR 再上伺服器級+T4。
- 🔴 缺口：OCR 每頁吞吐量/成本、UPS 斷電續航＝公開資料查無、須實測。
- **網路頻寬**：本地 LAN 服務機構內裝置；對外上行只做背景增量同步，可容忍斷線、穩態頻寬需求低。

## E6. 資安/法遵（地端放病歷，HIPAA 框架；台灣另對個資法/醫療法）
- 實體：機房門禁/訪客紀錄/上鎖監控/媒體管控。
- 加密：靜態資料(DB/檔/**備份**/端點)用 **AES-256**、金鑰與資料分離/最小權限/輪替。
- 存取稽核：唯一識別、自動登出、成功失敗都記。
- 備份/DR：資料備份+災難復原+緊急模式(HIPAA required)、**3-2-1 原則**、至少一份不可變/離線備份(Object Lock/WORM)防勒索；RTO/RPO 依臨床衝擊定。
- 斷電：UPS 撐到安全關機或切發電機、DB WAL/journal 防寫入中斷毀損（具體規格須自規劃）。

## E7. 建議方向（控制中樞）
1. **先評估 Tamanu** 開源（facility 級地端現成實證），對標我們需求；或用我們既有 HAPI 做機構地端 FHIR store。
2. 衝突＝FHIR ETag/版本樂觀鎖，避免 last-write-wins。
3. OCR 分流＝地端 CPU 先跑+逐欄位信心門檻，低信心送人工/雲覆核（與我們地端 OCR 定案一致）。
4. 硬體起點＝工業 mini-PC 16-32GB；高吞吐手寫 OCR 再加 T4。
5. 資安＝AES-256+3-2-1 備份+UPS 安全關機，對照 HIPAA＋台灣個資法/醫療法。

## E8. Tamanu 深入評估（背景研究 2026-10-27）＝結論：借鏡不照搬
- **授權🔴**：核心 **GPL-3.0（傳染 copyleft）**＋FHIR API 另採 **BSL 1.1**（只對中低收入國免費、**台灣非 LMIC→商用恐付費/受限**）。「地端交付客戶機構」很可能構成 GPL 散布→衍生碼須開源＝對商業 SaaS 結構性法律風險【待法務】。
- **非 FHIR-native**：內部自家 Postgres schema，另有 FHIR worker「物化」成 FHIR 匯出；**我們既有 HAPI+IG profile+安全攔截器套不進去、幾乎白做**，只能邊界對接。
- **零長照/健保/繁中**：急性醫院 EMR/疾病監測導向，長照(評估/計畫/給付/個管)全缺、繁中要自己翻、台灣流程零適配。
- **同步設計強(值得抄)**：Universal Sync 2.0＝DB trigger 蓋 **tick 戳記**增量、中央**邏輯時鐘(logical clock)**全域排序、**欄位級**衝突解；facility server 區網在即可無限離線；壞了可從中央重建。desktop=Electron、mobile=React Native+SQLite、DB=PostgreSQL。
- **活躍但社群小**：v2.66(2025-10)、19,033 commits、每週多版；但 GitHub ~10 stars＝單一公司主導、無台灣/長照社群支援。
- **建議＝借鏡不照搬**：主系統**用既有 HAPI 自建地端**，同步**抄 Tamanu 設計思路(tick 增量+邏輯時鐘全域排序+欄位級衝突)**；HAPI/IG/攔截器 100% 續用不浪費。抄「公開設計思路」無授權問題（不用其 GPL 程式碼）。
- 🔴 待法務：GPL「地端部署」是否觸發 copyleft＋BSL 台灣商用條款(向 BES 問 Additional Use Grant)。
- 來源：github.com/beyondessential/tamanu、bes.au/about/open-source、Universal Sync 部落格。

## 來源
- Tamanu：bes.au/products/tamanu、globalgoodsguidebook.org
- Bahmni/OpenMRS：bahmni.atlassian.net、talk.openmrs.org
- offline-first：neon.com local-first、progressivewebapps.com offline-first
- FHIR ETag：docs.cloud.google.com/healthcare-api/docs/fhir-etag
- 邊緣 OCR 信心分層：theneuralbase.com ocr-for-ai、healthedge.com OCR pipeline
- 硬體：onlogic.com mini-pc/servers、pcserverandparts.com edge
- 資安：accountablehq.com HIPAA、censinet.com 3-2-1
