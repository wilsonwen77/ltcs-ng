# 🔆 長照 ltcs-ng — 即時工作狀態板

> **最後更新：2026-11-06 00:00 台北** ｜ 維護：控制中樞（主控）
> 手機可開。這是六條 AI lane 的即時工作板；詳細進度見 `docs/PROGRESS.md`；文件索引見 `docs/DOC-REGISTRY.md`。
> 控制中樞每次狀態變化（派工／完成／暫停）都會刷新本檔的時間戳與下表。

---

## 現在狀態：✅ 四包錢計價端到端（A/B）＋bodyHub＋規範查詢＋粉藍主題 A 皆交付；本輪完成定期審查與記錄修補；各 lane 待命

| Lane | 現在在做 | 狀態 |
|---|---|---|
| **控制中樞** | 定期審查（規格↔進度交叉比對）＋記錄修補（刷新本板/PROGRESS 檔頭、.gitignore 擋 82MB OCR 二進位、廣播 Lane-G 工作樹 delta 待收） | 🛠️ 施工中（本輪） |
| **p0b 後端** | 四包錢計價引擎/碼表 66＋charge-estimate 端點已交付；真 HAPI／用藥史接線殘留 | 💤 待命（session failed，工作保存） |
| **F 前端** | 計價試算頁＋bodyHub＋規範查詢頁＋粉藍主題 A 已交付；個案寫讀真接線殘留 | 💤 待命（session failed，工作保存） |
| **Lane-I 基礎設施** | B1＋AuditEvent 地基入版、appointment 真 HAPI 衝突驗證債已收斂 | 💤 idle 待命 |
| **G FHIR-IG** | B3 評估量表 canonical 34/34 完成；**工作樹 147 檔 date-only churn 已根治**（Wilson 授權，`igDate()` 決定性化 commit `53a67c5`、檔案已復原） | 💤 idle 待命（工作樹乾淨） |
| **R 可靠性** | 整條收束；durable scheduler/outbox（Codex C-02）待部署階段 | 💤 待命（live 待部署階段） |

**一句話**：四包錢計價（A 接線＋B 試算頁/bodyHub）、規範即時查詢、粉藍主題 A 都已交付並驗收；11/05 依「依序做」收 C-01 地基——複驗確認逐物件授權早已到位，補掉申報台帳去重的跨病人 IDOR＋領域端點 leaky 攻防，異質審查 PASS（905 測試綠）。C-01 僅剩生產級 IdP（RS256）待你定。金額/碼表/配分紅線維持待官方正本＋Wilson。

> 📦 **版本控制**：2026-10-27 建立 git 基線。密鑰 `infra/secrets/bff.env` 已排除未入版。2026-11-04 審核修補：OCR 模型 `*.traineddata`（82MB）已加 `.gitignore` 擋入版；Lane-G 的 147 檔 SD delta（純 date 戳 churn）Wilson 授權接管，已根治根因（`igDate()` 決定性化 `53a67c5`）並復原檔案，**工作樹已全乾淨**。OCR 語言模型改「包進映像/安裝包、客戶端解壓即用不下載」（`fab8452`：Dockerfile 烘入＋建置守門＋`prepare:models`＋sha256 驗證）。

---

## 📍 下一里程碑
以隔離 HAPI＋Keycloak 完成 MedicationStatement 真實讀寫／冪等／deny 矩陣與正式 scope 配置 → 跑官方 FHIR L2／final gate → 明確路徑落版。OCR 原圖雲端路徑已程式封鎖；本機 OCR 去識別文字 gateway 未完成前 Gemini 仍 blocked。第一波五模組（用藥/菜單/倉儲/照顧者/輔具）正式 deployment closure 仍未閉合，為 v2.5 既定下一交付單位。

## 🔴 等 Wilson（碰到才停）
- 🕒 **Gemini 金鑰輪替＝最後再改（Wilson 2026-10-27 指示「不急」）**；藥袋／處方箋原圖不得上雲，只有本機去識別檢核通過的最小文字可送 Gemini；守衛未實作前維持 blocked。
- 🔴 **依賴升級債**：backend production audit 尚有 5 high（Nest/Express/body-parser/multer/path-to-regexp 鏈；完整修復要求 Nest major migration）；frontend Router 6.30.6 high 清零，仍有 2 moderate 要到 Router 7；OCR 已升 BullMQ/ioredis，production audit 0。其餘不得在未做相容性回歸下強制升級。
- 🔴 **四包錢所有金額/碼表/部分負擔/官方評鑑配分＝紅線**，須官方附表正本＋Wilson 終覆核（研究已佔位、禁寫死；官方值已異質審零不符但上線前仍須人工覆核）。
- 🔴 Batch7-8 申報/薪資（金流紅線）、政府支審 API 現行版次、Tier2 醫師簽章（醫事卡）＝待官方與 Wilson。
- 🟢 ~~C-01 伺服器逐物件授權~~：2026-11-05 複驗，C-01 逐物件授權早已實作且 Codex 多輪審過；本輪補掉唯一殘留漏洞（申報台帳去重命中回傳未綁 patient-scope → 跨病人 IDOR，`d3729d8`）＋領域端點 leaky 攻防（`bcb2d46`），異質審查 PASS。殘留：其餘領域端點 leaky 覆蓋、update/remove 真 HAPI 回歸（HAPI 未起時 skip）。
- 🔴 **C-01 生產級 token 驗證待你定 IdP**：目前 RS256/JWKS 未實作，後端對非本機環境 boot 直接擋（fail-closed，不是可繞過）；上線前須你指定正式身分提供者（IdP）才能接。
- 🟢 ~~C-02 可靠性骨幹~~（複驗）：durable scheduler/outbox/retry-DLQ/補掃/時間升級/持久化**早已建好且 17 份測試**（89 綠/33 需 Redis skip），STATUS「整條收束」屬實。本輪補 live outbox「非重試錯誤快速進 DLQ」parity（`01d27dc`）。剩餘＝整合接線＋基礎設施保證＋你的決策（見下）。
- 🔴 **C-02 待你決策**：①告警升級「對象/管道/未確認重發政策」（生命安全提醒超時未處理要通知到誰、走什麼管道）；②正式部署保證（Redis AOF fsync 政策 everysec vs always、是否多副本、跨程序嚴格互斥）。
- 🟠 **C-02 可現在做但需 live 基礎設施驗證**：排程資料源改接真 FHIR（現為 demo 記憶體）、flag 寫回改 FhirFlagSink→FHIR、outbox 接 BFF 申報台帳；證明需起 live Redis+HAPI。
- 🟠 **規格未凍結**＝垂直模組疊在地基之上；C-01/C-02 地基骨幹已收（見上），規格凍結為後續里程碑。
- ✅ ~~Lane-G 工作樹 147 檔 SD delta~~：2026-11-04 Wilson 授權接管，根因（`igDate()` 牆鐘）已修、檔案復原、工作樹乾淨。（殘留：產生器輸出 LF 與 repo CRLF 偶有換行噪音，git diff 歸零、benign；要永久靜音可加 `.gitattributes`。）

## 圖例
🛠️ 施工中 ｜ ⏳ 審查/驗證中 ｜ 💤 待命 ｜ ✅ 完成升綠 ｜ 🔴 卡住/等人
