# 連續開發交付總結（2026-11-03）＋紅線解禁決策清單

> 建立：2026-11-03 台北 ｜ 寫者：控制中樞 ｜ 類型：交付總結（供 Wilson 邊界決策）
> 範圍：本 session 多 Session 連續開發（Wave 1-3＋整合驗收）的非紅線成果彙整。
> 北極星：機構端好用便利真實服務。全程紅線（金額/碼表/對外/薪資/配分/簽章）排除、停等 Wilson。

---

## 一、已交付並驗收（全獨立複驗＋親跑測試）

| # | 成果 | 寫者 | 證據 | 複驗 |
|---|---|---|---|---|
| 1 | 人員 4 類→**六類**＋employmentRelation | w1-backend | personnel.contract.ts 六碼＋36 測 | ✅ 親跑 |
| 2 | 服務類型三分軸 CodeSystem＋ConceptMap | Lane-G | FacilityServiceType(4)＋ServiceType→Facility 對映 | ✅ 只動 fhir-ig、無紅線 |
| 3 | **喘息服務**：場域 CodeSystem＋respite 記錄模組＋前端頁 | Lane-G/w1-backend/w1-frontend | RespiteServiceSetting(5)＋Observation 骨架＋前端頁 | ✅ 52+9 測綠、無 GA/金額 |
| 4 | **intake 長照3.0 放寬**（年輕型失智/PAC/外籍可社區式） | w1-backend | 參數化＋intake-eligibility 測 | ✅ 綠、無四包錢 |
| 5 | **評鑑**：四大項 CodeSystem＋自評前端頁 | Lane-G/w1-frontend | FacilityAccreditationDomain(4)＋自評頁 | ✅ 15 測綠、無官方配分 |
| 6 | 定位告警可視（mock fallback）＋ glucose 分類修＋fall/wound-stats 補測試 | w1-frontend/w1-backend | — | ✅ 親跑綠 |

**非紅線測試總計**：host 全回歸 **1423 測綠**（後端 875＋前端 548，0 failed、無假綠）。

## 二、整合驗收（真 HAPI）

- **真 stack 起**（Lane-I；控制中樞親查容器）：ltcsng-pg(healthy)/keycloak(realm ltcsng)/hapi(8080 Started)。
- **integration.hapi 37 passed**（隔離/compartment/partition/403 全綠）。
- **跨租戶 403 真機活證成立**：exit 403＋攔截碼「跨租戶拒絕: token.tenant=tenant-A request.tenant=tenant-B」＝真機層「故意違規被擋」實證（mock 層另由控制中樞親驗）。
- 44 敗根因＝非 code bug（漏環境旗標＋缺 gitignore IG 產物）。

## 三、殘留（非紅線、已知、不阻擋）

- 🟠 新模組（respite/personnel/facility-service-type）**無逐模組專屬真 HAPI E2E**（繼承已證實的共用攔截器保護；逐模組屬邊際，列殘留不硬推）。
- 🟠 IG 建置管線：organization 整合測試依賴 gitignore 的 IG 產物（w1-backend 修中：測試前自動重生 IG）。
- 🟠 docker stack 現留著 Up（可拆、可留作真資料展示）。
- 🟠 2 筆 MedicationStatement 純測試資料缺口（非本波）。
- 🟠 ServiceType full-converge（棄用舊碼）＝裁定留後議。

---

## 四、🔴 紅線解禁決策清單（需 Wilson 授權＋官方正本才能動）

> 以下全部**刻意未做**、維持停等。要往下必須你逐項解禁，並提供官方正本資料。

| 紅線項 | 要做什麼 | 解禁需要你給什麼 | 影響 |
|---|---|---|---|
| **四包錢計價** | ChargeItem 碼表單價、CMS2-8 月額、外籍30%、部分負擔、原民離島價差 | **官方附表正本**（L0070059 附表二/四/四之一；或縣市公告 PDF） | 請款金額計算 |
| **對外申報（支審）** | 申報檔格式、上傳、退件重送、核撥對帳 | **支審 API 現行版次**（確認是否 >2.2.1）＋驗證/供應者資格 | 政府介接 |
| **薪資** | 員工薪資/抽成/加班計算 | 計算規則＋個資處理授權 | 金流 |
| **官方評鑑配分** | 四大項題數/配分/合格門檻數字 | 官方評鑑基準正本（各服務類型版） | 評鑑計分 |
| **Tier2 醫師簽章處方** | 電子簽核（Provenance/Signature＋醫事憑證） | 醫事卡/CA 介接授權 | 處方法遵 |
| **MOHW 官方 26/28 表單碼** | 評估量表官方題項/計分（28 residual 量表） | 官方 26·28 表單碼表 | 評估細格 |

**建議**：你一次解禁一項、給對應官方正本，我才接著做該項（會先凍結該項 INTENT-SPEC、走 L 級完整流程＋異質審）。

---

📝 白話摘要：這份是連續開發的完整交付清單——非紅線的政府缺口功能（人員六類、服務類型軸、喘息、intake放寬、評鑑自評）全做完也驗收了（1423 測綠＋真機 403 活證）。剩下全是要你授權＋官方碼表才能動的紅線（四包錢金額、對外申報、薪資、官方配分、醫師簽章、官方表單碼）。你要往下就挑一項、給官方正本，我接著做。
