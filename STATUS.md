# 🔆 長照 ltcs-ng — 即時工作狀態板

> **最後更新：2026-10-26 21:05 台北** ｜ 維護：控制中樞（主控）
> 手機可開。這是六條 AI lane 的即時工作板；詳細進度見 `docs/PROGRESS.md`；文件索引見 `docs/DOC-REGISTRY.md`。
> 控制中樞每次狀態變化（派工／完成／暫停）都會刷新本檔的時間戳與下表。

---

## 現在狀態：🟢 全力推進 — 四線同時開跑（Lane-I 地基修／G 備料／p0b M3 打包／F 收緊 id 守衛）

| Lane | 現在在做 | 狀態 |
|---|---|---|
| **p0b 後端** | ✅M3 prod 打包硬化（Dockerfile 缺表即 fail、374 測、build 實證 dist 含型別表）；Stage2 careplan 待 Lane-I 地基 | 💤 待命 |
| **F 前端** | ✅Task1 已交付 `a84a000`；🛠️Task2 讀路徑接真後端（健康/評估/intake/careplan 檢視；寫路徑/submit 等 B1） | 🛠️ 施工中 |
| **Lane-I 基礎設施** | 地基 B1 程式已落地＋maven 90 測綠（控制者讀 surefire 親驗，含 TenantProvenanceGuard 10 測）；待確認 Codex 安全複審＋提交 | ⏳ 待審確認 |
| **G FHIR-IG** | ✅三件備料升綠（Questionnaire/QR＋MedicationStatement＋AuditEvent，Codex R3 通過＋控制者親驗 validate/selftest/term 全綠，commit dec9921）；L2 62→70 待 java | 💤 待命 |
| **R 可靠性** | 整條收束 | 💤 待命（live 待部署階段） |

**一句話**：✅專案首次落版（git 基線 `7b0c923`，此前零 commit＝重大風險已解）＋控制者親驗後端 369／前端 256 全綠。OCR 凍結等金鑰；careplan server 層硬化待整合。

> 📦 **版本控制**：2026-10-27 建立 git 基線（此前整個專案無 git）。密鑰 `infra/secrets/bff.env` 已排除未入版。

---

## 📍 下一里程碑
兩個 Codex 大審回來 → 控制者親驗升綠 → OCR 真辨識（**需 Wilson 先給 Gemini 月費上限**才啟用）。

## 🔴 等 Wilson（碰到才停）
- 🕒 **Gemini 金鑰輪替＝最後再改（Wilson 2026-10-27 指示「不急」）**；OCR 維持凍結、不擋其他。輪替時連同成本改 Google 帳單側硬 quota＋金鑰改 docker secrets。
- 24h 獨立稽核授權(task_88ac696b)、Batch7-8 申報/薪資（金流紅線）、官方政府碼表來源、配色(A/B)
- （文件索引 AGENTS.md 指標已於磁碟補上、解除）

## 圖例
🛠️ 施工中 ｜ ⏳ 審查/驗證中 ｜ 💤 待命 ｜ ✅ 完成升綠 ｜ 🔴 卡住/等人
