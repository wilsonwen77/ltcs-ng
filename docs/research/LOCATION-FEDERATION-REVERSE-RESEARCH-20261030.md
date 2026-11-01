# ltcs-ng × 定位系統（Location）介面核對摘要（反向研究）

> 🔒 位置：`D:\life\ltcs-ng\docs\research\LOCATION-FEDERATION-REVERSE-RESEARCH-20261030.md`
> 📌 類型：**研究／分析（未凍結）**｜產出：2026-10-31 台北｜專案：ltcs-ng
> ⚠️ 純研究、**不改程式、不動他人 .claude**。
> 📚 實測來源：`D:/location/{README.md,AGENTS.md,MODULE-SPEC-REGISTRY.md}`（逐讀）。
> 🧭 背景：Wilson 經 PLE-Q session 轉達——聯盟實為**三方**：①PLE-Q 體適能（`D:\pleq`）②ltcs-ng 長照主控（`D:\life\ltcs-ng`）③定位系統 Location（`D:\location`）。要 ltcs-ng 核對 ltcs-ng×Location 介面並判斷三方帳本怎麼擴。

---

## 結論先行
**ltcs-ng×定位系統可對接、且連動價值高（SOS/跌倒/遊走偵測直餵長照安全照護）；但兩系統異構**——定位系統**非 FHIR-native**、有自己的身分/租戶/資料模型，且**對外整合層（M11 Webhook/ERP adapter）與前端/部署皆未建**。與 PLE-Q 案同一結論：**介面契約可先談、但即時跨系統讀寫要等 ltcs-ng 授權大門＋定位系統對外整合層建好**。架構上應採 **hub-and-spoke（ltcs-ng＝FHIR hub，PLE-Q 與 Location 為兩條 spoke），非三方互相直連**。

---

## 1. 定位系統身分（實測）
- **非 FHIR**：自有資料模型 70+ 表（installations/tenants/sites/floors/zones/assets/devices/observations/position_estimates/safety_events/audit/outbox…）。
- **身分 M01**：principals/sessions/active_contexts、OIDC port、JWT、`/v1/me`、ActiveContext（tenant/site 只信 token、不信 body）。
- **租戶 M02**：installation/brand/tenant/site 四層 + **FORCE RLS** + 複合 FK 跨租戶隔離（與 ltcs-ng 的 HAPI partition+逐物件 enforce 理念一致、實作不同）。
- **對外整合 M11**：outbox + **Webhook + ERP adapter**＝對外介面層，**domain 已 commit 但 Webhook/ERP adapter 未建**。
- **契約**：OpenAPI（`execution-spec/03_openapi.yaml`、`packages/contracts`）。🟠【未證實】確切對外 endpoint 清單本研究未逐一讀 openapi。
- **現況成熟度**：地基+domain/schema 多已 commit（accepted-with-residual）；**前端（App/Web 含登入 UI T10/T11）、部署/e2e（T14-17）、對外 adapter 皆未建**。
- **紅線（實測）**：位置屬敏感個資；身分非帳號；FORCE RLS 跨租戶牆；audit append-only hash chain；建模線隱私預設拒絕外送（MODEL-T33）。

## 2. ltcs-ng×定位系統 介面核對（需要哪些對接）

| 定位系統側 | ltcs-ng（FHIR）對映 | 方向/承載 | 說明 |
|---|---|---|---|
| **asset（被定位的人）** | **Patient**（住民） | 身分對映 | 戴定位器的住民＝Location asset＝ltcs-ng Patient；需 asset↔Patient 對應（不可用裝置序號當人） |
| **safety_events（SOS/跌倒/溫度）** | **跌倒紀錄 Observation `ltc-fall-event`／Flag／告警** | Location → ltcs-ng（事件推送） | **最強連動**：定位偵測跌倒/SOS → 餵 ltcs-ng 跌倒紀錄或觸發 Flag（與 PLE-Q 單腳站→跌倒風險同屬「安全照護」匯流）。判讀/照護決策由 ltcs-ng 做 |
| **position_estimate（即時位置）** | **FHIR Location／Encounter.location／（或不落 FHIR，只當事件）** | Location → ltcs-ng（選擇性） | 連續高頻位置**不建議全寫 FHIR**（量大）；只在「進出區域/遊走/離開安全區」等**有意義事件**時寫或觸發，比照事件模式 |
| **sites/floors/zones（場域幾何）** | **FHIR Location（機構/大樓/樓層/區域/床位）+ BedAssignment** | 對映/對齊 | ltcs-ng 已有 Location 階層+床位；定位系統 site/floor/zone 需與 ltcs-ng Location 對映（ConceptMap 或 identifier 對應），避免兩套場域真相 |
| **devices（定位終端）** | **FHIR Device** | 對映（選擇性） | 若 ltcs-ng 要知道住民配戴哪個定位器 |
| **歸位/清點/交接（M08-ops，未建）** | ltcs-ng 既有交班/清點（部分已建） | 日後 | 兩邊都有「交接/清點」概念，日後可對齊避免重複 |

**身分/租戶對齊**：
- 定位系統 tenant/site（token ActiveContext）↔ ltcs-ng tenant + Organization/Location。
- 定位系統 asset(人) ↔ ltcs-ng Patient（患者）。
- 兩系統**都是 token 驅動多租戶**、理念相容；但**無任一方對另一方的 OAuth/聯邦**（定位系統 Webhook/adapter 未建、ltcs-ng 授權大門未建）＝**同一阻擋點**。

## 3. 風險與紅線（與 PLE-Q 案一致、且位置更敏感）
- **位置＝高敏感個資**：比體適能數值更敏感；跨系統傳輸須分項 Consent（ltcs-ng Consent 未建）＋地端境內＋最小化（只送事件/對應，不送連續軌跡原始流）。
- **無診斷**：定位事件（跌倒/SOS）寫 ltcs-ng 應為「事件觀測」，判讀/派遣由照護端，不由定位系統下醫療結論（定位系統 M08 自己也明訂「不當醫療診斷/救援派遣」）。
- **多租戶**：兩套各自 fail-closed；跨系統對接須最小權限、租戶對映不可錯接；定位系統 asset↔ltcs-ng Patient 對應表本身即敏感。
- **對外介接紅線**：定位系統 M11「不在核心 transaction 呼叫外部系統」；ltcs-ng「禁主動外呼」。→ 對接宜走**事件/outbox 非同步**，非同步阻塞呼叫。

## 4. 三方帳本（ledger）怎麼擴 —— 判斷

**架構判定：hub-and-spoke，非三方互連。**
- ltcs-ng＝FHIR hub；PLE-Q（體適能）與 Location（定位）各為一條 spoke，各自與 ltcs-ng 有**雙邊契約**。
- PLE-Q↔Location 幾乎無直接介面（體適能 vs 定位，領域不交集）。
- 故帳本應記**兩份雙邊契約 + 一個共用地基**：
  - **Contract A**：PLE-Q × ltcs-ng（體適能）＝現 v0.1（canonical `CONTRACT-v0.1-canonical.txt`）。
  - **Contract B**：Location × ltcs-ng（定位/安全）＝**本研究新起、待雙方對齊**。
  - **共用地基**：ltcs-ng 授權大門（OAuth/OIDC+JWKS+Consent）＝兩條 spoke 共同依賴（`INTENT-authz-server-consent-v1`）。

**ledger 擴法（輕量）**：每份契約一列、各自 canonical+hash；每方維護自己的鏡像。但——
- 🔴 **真三方互核需 Location 端自己的 session 參與**：我（ltcs-ng）可讀 D:\location 做本核對，但**無法代定位系統維護它的鏡像+hash+確認**（那須定位系統 writer/session）。
- → **建議 Wilson 開第三條 session（Location lane）**，才能讓 Contract B 的 canonical 由定位系統端確認、三方帳本真正互核。在那之前，Contract B 僅為 ltcs-ng 單邊核對草案。

## 5. 結論／不確定性／反面立場
- **結論**：ltcs-ng×Location 對接可行、連動價值高（SOS/跌倒匯流長照安全照護）；採 hub-and-spoke；Contract B 待起；受同一阻擋點（ltcs-ng 授權大門＋Consent＋Location 對外 adapter）限制。
- **不確定性**：🟠 Location 確切對外 endpoint/openapi 未逐一讀；🟠 asset↔Patient、site↔FHIR Location 的對應鍵格式未定；🟠 Location 端能否簽發/被授予 token 未知（其對外 adapter 未建）。
- **反面立場**：位置資料極敏感、Location 對外層與 ltcs-ng 授權大門都沒建——**Contract B 現在只宜「紙上對齊」，不宜排任何即時對接施工**，優先級應低於先把 ltcs-ng 授權大門（共用地基）與 PLE-Q Contract A 走完；否則同時開兩條未成熟的跨系統接線，風險乘數。

## 6. 需定位系統端回覆/確認（若開 Location session）
1. 對外介面：走 OpenAPI REST 還是 outbox/Webhook 事件？確切 endpoint？
2. asset↔Patient、site/zone↔FHIR Location 對應鍵（identifier 格式）？
3. safety_event（SOS/跌倒）要以什麼結構推給 ltcs-ng（FHIR Observation？事件 envelope？）？
4. token/聯邦：Location 端能否被授予 ltcs-ng token（當 SMART client）或反之？
5. 位置資料最小化/Consent/境內的具體把關？

---
📝 **白話摘要**：第三個夥伴是「定位系統」（知道人在哪、跌倒了沒、按了 SOS）。它跟長照最有價值的接點就是「跌倒/SOS 自動變成長照的跌倒紀錄或警示」，還有「site/樓層/區域對到長照的機構/床位」、「被定位的人對到病人」。但它跟 PLE-Q 一樣：系統是好的，可是「對外的門」還沒蓋，長照這邊發 token 的授權大門也還沒蓋。而且位置比體適能更敏感。所以建議：①三方其實是「長照當中央、PLE-Q 和定位各接一條」的輻射狀，不是三個互接 ②帳本記兩份雙邊契約+一個共用地基（授權大門）③要真正三方對帳，定位系統得自己開一條 session 來顧它那份，建議 Wilson 開 ④現在只宜紙上對齊，別急著接線，先把授權大門和 PLE-Q 那條走完。
