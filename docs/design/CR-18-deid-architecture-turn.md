# CR-18 去識別架構轉向 — 1 頁設計（過目版）

> 類型：📋 規劃（設計先行，**本輪不寫碼**）。日期：2026-11-19 台北。作者：intake writer session。
> Wilson 裁示（乙＋丙）：**正式主檔保留原值全 PII（欄位級加密＋存取控管＋稽核）；去識別只在匯出/研究集/日誌跑，不在 canonical 主檔落地跑**。過目 OK 才給進碼綠燈。
> 凍結意圖｜Goal：去識別由「ingestion 落地抹」轉為「主檔保留原值（加密）＋只在匯出/日誌去識別」，連動改 CR-13 落地抹號。｜未來寫碼 Writer 域：`backend/src/deid/**`＋`backend/src/fhir/write-pipeline.service.ts`＋`backend/src/intake/**`（CR-13 身分證改保留）＋`backend/test`。｜🔴 非目標：不碰金流；正式 KMS/金鑰輪替不實作（列殘留）；真人資料全程用測試假資料。

## 1. 哪些欄位加密（全辨識 PII 的 FHIR 落點）
| 落點 | 現況 | 轉向後 |
|---|---|---|
| 住民身分證 `Patient.identifier`（身分證字號 system） | （intake 未落結構化 ID） | **加密保留**（value→密文信封） |
| 照顧者/代理人身分證 `RelatedPerson` `CAREGIVER_NATIONAL_ID_EXT.valueString` | 落地抹 `[REDACTED-ID]` | **改加密保留**（見 §5） |
| 外籍居留證（Major A-1 原漏接） | 未處理 | **加密保留**（官方居留證格式待 CR-PRE，不臆造；加密與格式無關，可先保留原值） |
| `Patient.name` / `RelatedPerson.name`（family/given/text） | 病人/家屬保留明文；員工亂碼 | **加密保留**（含員工名；亂碼移到匯出/日誌層） |
| `Patient.telecom` / `RelatedPerson.telecom`（phone/email value） | 明文 | **加密保留** |
| `Patient.address`（line/city/postalCode/text） | 明文 | **加密保留**（geolocation 經緯度＝營運，不加密） |
| `Patient.birthDate`（準識別子） | 明文 | 加密（選配，列 L 級評估；預設加密） |
| 自由文字手打 PII（`text`/`*String` 內夾帶身分證/電話/email，現 M3） | ingestion 抹 | 保留；**偵測改掛匯出層或改可設定**（§4） |

## 2. 加密方案
- **欄位級對稱加密：AES-256-GCM（authenticated encryption）＋ envelope（資料金鑰 DEK 由 KEK 包裹）**。密文信封存 `{ciphertext, iv, authTag, keyId, alg}`（取代原欄位值或掛 `_encrypted` 伴隨元素）。
- **選型理由**：GCM 同時給機密性＋完整性（authTag 防竄改，對應 §6 mutation）；envelope 讓未來換 KMS/輪替金鑰只需換 KEK、免重加密全庫；對稱＝效能可接受（PII 欄位短）。
- **dev 金鑰來源＝config/env 測試金鑰**（比照既有 `DEID_SALT` 模式：`loadConfig` 驗證「啟用則金鑰必填」，缺金鑰→fail-closed 拒啟動）。
- 🔴 **正式 KMS（如 AWS KMS/HashiCorp Vault）＋金鑰輪替＝紅線不實作、列殘留回 Wilson**；本階段只做「介面抽象＋dev 對稱金鑰」實作，正式 provider 留 seam。

## 3. 誰能解密看原值（復用既有 scope＋tenant-authz）
- **讀路徑新增解密閘（read-pipeline，對稱於現 write-pipeline）**：預設回「遮罩占位」；僅當 **①scope 具 PII 解密能力 ②tenant-authz 本租戶 ③patient-scope 僅限本住民** 三者皆過才解密回原值。
- 可解密 scope（提案，待 Wilson 確認）：`user/*.read` 具 supervisor 角色 ＋ 明確 `pii-unmask`（或既有高權 scope 映射）→ 可解密；`caregiver`（照護執行）→ 限本案所需欄位；`family`（patient-scope）→ 僅本住民、不含他住民/照顧者敏感號。
- **未授權角色讀原號→擋（403，L 級故意違規被擋證據）**；跨租戶讀→現有 CROSS-TENANT 403 不變。

## 4. 匯出/研究集/日誌去識別層
- **從 ingestion write-pipeline 主路徑移除「結構化 ID 去識別」**（write-pipeline 改為：安全參照＋租戶蓋章＋加密，**不再抹 ID**）。
- **deid 改掛匯出路徑**：`$export`/研究集萃取/日誌 sink 出口時，對密文**解密後再去識別**（身分證→`[REDACTED-ID]`、人名→假名）＝研究集/日誌不含真 PII。
- **自由文字手打 PII 防洩（現 M3）**：保留在匯出層；ingestion 端改為**可設定**（預設關或輕量留存，由 config 決定），避免主檔文字被抹掉原值。

## 5. 連動 CR-13
- 現行：照顧者/代理人 `CAREGIVER_NATIONAL_ID_EXT.valueString` 經 write-pipeline 抹成 `[REDACTED-ID]`（原值遺失）。
- 轉向：改為 **`valueString` 存密文信封（或改 `identifier.value` 加密）**，主檔保留原值（加密）；授權者讀→解密原號，匯出/日誌→遮罩。
- 連動改測：CR-13 去識別測改為「授權讀→原號、未授權讀→擋、匯出→`[REDACTED-ID]`」；角色後綴冪等/塌縮測不受影響（§Major B 已收）。

## 6. L 級驗收要件（列舉）
allow（授權者解密見原值）｜deny（未授權讀原號→403）｜dependency（金鑰缺/不可用→fail-closed：拒解密、回遮罩或 503，不明文外洩）｜mutation（竄改 ciphertext/authTag→GCM 驗證失敗→拒）｜**故意違規被擋**（未授權讀原號實證非零 exit/穩定碼）｜金鑰管理（dev 金鑰 config 來源、缺則拒啟動）｜**存取稽核**（每次解密記錄 who/when/欄位/住民，供事後查）。

## 7. 風險/殘留
- 🔴 正式 KMS、金鑰輪替＝紅線、未實作、列殘留。
- 🟡 **可搜尋性**：加密欄位無法用 FHIR search param 查（如 identifier 搜身分證）→ 需 blind-index 或保留明文搜尋面（取捨，列 L 級評估）。
- 🟡 **效能**：每筆讀/寫加解密開銷（PII 欄位短，預估可接受；需量測）。
- 🟡 **既有已落地資料遷移**：現有被抹成 `[REDACTED-ID]` 的紀錄**原值已遺失、無法復原**；遷移只能「自此向前保留」，舊抹號資料列殘留。
- 🟡 自由文字未知第三方人名 NER 盲區（既有 P0 外殘留，不變）。

---
**本輪到設計為止、不寫碼。** 過目（Wilson＋NG0＋控制中樞）OK 後再給進碼綠燈。碰紅線（KMS/金鑰輪替/金流/真人 PII）停回報。
