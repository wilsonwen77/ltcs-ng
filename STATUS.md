# 🔆 長照 ltcs-ng — 即時工作狀態板

> **最後更新：2026-11-01 03:40 台北** ｜ 維護：控制中樞（主控）
> 手機可開。這是六條 AI lane 的即時工作板；詳細進度見 `docs/PROGRESS.md`；文件索引見 `docs/DOC-REGISTRY.md`。
> 控制中樞每次狀態變化（派工／完成／暫停）都會刷新本檔的時間戳與下表。

---

## 現在狀態：📋 政府規劃七大缺口研究完成＋計畫書 SPEC-BASELINE v2.4 落版；各 lane 待命；工作樹已清理

| Lane | 現在在做 | 狀態 |
|---|---|---|
| **控制中樞** | 政府缺口研究→SPEC-BASELINE v2.4＋DOC-REGISTRY 登記＋研發日誌＋廣播（commit d00e791）；工作樹髒檔清理中 | 🛠️ 施工中 |
| **p0b 後端** | 藥品接管回歸綠（436 passed）；真 HAPI／用藥史接線殘留 | 💤 待命（session failed，工作保存） |
| **F 前端** | `/medication` 查詢入口完成；個案寫讀未接 | 💤 待命（session failed，工作保存） |
| **Lane-I 基礎設施** | B1＋AuditEvent 地基入版、appointment 真 HAPI 衝突驗證債已收斂；已收規格廣播 v2.4 | 💤 idle 待命 |
| **G FHIR-IG** | B3 評估量表 canonical 34/34 完成；待折入 MODULE-MATRIX（等 Wilson 派工） | 💤 idle 待命 |
| **R 可靠性** | 整條收束 | 💤 待命（live 待部署階段） |

**一句話**：本輪完成政府規劃七大缺口研究並更新計畫書 v2.4（人員由4類更正為六類等），已登記＋寫研發日誌＋廣播讓各 lane 看得到；規格表 MODULE-MATRIX 待 Wilson 裁定派 Lane-G 折入。

> 📦 **版本控制**：2026-10-27 建立 git 基線。密鑰 `infra/secrets/bff.env` 已排除未入版。2026-11-01 清理工作樹：fhir-ig date 戳、治理檔、未追蹤研究/intent 文件入版。

---

## 📍 下一里程碑
以隔離 HAPI＋Keycloak 完成 MedicationStatement 真實讀寫／冪等／deny 矩陣與正式 scope 配置 → 跑官方 FHIR L2／final gate → 明確路徑落版。OCR 原圖雲端路徑已程式封鎖；本機 OCR 去識別文字 gateway 未完成前 Gemini 仍 blocked。

## 🔴 等 Wilson（碰到才停）
- 🕒 **Gemini 金鑰輪替＝最後再改（Wilson 2026-10-27 指示「不急」）**；藥袋／處方箋原圖不得上雲，只有本機去識別檢核通過的最小文字可送 Gemini；守衛未實作前維持 blocked。
- 🔴 **依賴升級債**：backend production audit 尚有 5 high（Nest/Express/body-parser/multer/path-to-regexp 鏈；完整修復要求 Nest major migration）；frontend Router 6.30.6 high 清零，仍有 2 moderate 要到 Router 7；OCR 已升 BullMQ/ioredis，production audit 0。其餘不得在未做相容性回歸下強制升級。
- 24h 獨立稽核授權(task_88ac696b)、Batch7-8 申報/薪資（金流紅線）、官方政府碼表來源、配色(A/B)
- **🆕 規格表 MODULE-MATRIX（Lane-G 獨佔）折入 v2.4 七缺口＝待 Wilson 裁定派 Lane-G**（控制中樞不搶寫）
- **🆕 四包錢所有金額/碼表/部分負擔/官方評鑑配分＝紅線，須官方附表正本＋Wilson**（研究已佔位、禁寫死）
- （文件索引 AGENTS.md 指標已於磁碟補上、解除）

## 圖例
🛠️ 施工中 ｜ ⏳ 審查/驗證中 ｜ 💤 待命 ｜ ✅ 完成升綠 ｜ 🔴 卡住/等人
