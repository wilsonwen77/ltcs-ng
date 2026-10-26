# 🔆 長照 ltcs-ng — 即時工作狀態板

> **最後更新：2026-10-26 21:05 台北** ｜ 維護：控制中樞（主控）
> 手機可開。這是六條 AI lane 的即時工作板；詳細進度見 `docs/PROGRESS.md`；文件索引見 `docs/DOC-REGISTRY.md`。
> 控制中樞每次狀態變化（派工／完成／暫停）都會刷新本檔的時間戳與下表。

---

## 現在狀態：⏳ 三個 Codex 複審背景跑中 — 全隊待回

| Lane | 現在在做 | 狀態 |
|---|---|---|
| **p0b 後端** | careplan 端點 QF-20 同根止損（明確漏洞已關、369 測；provenance/compartment 殘留＝server 層待 Lane-I）；M3 待親驗 | 💤 待命 |
| **F 前端** | careplan 檢視頁 R1：3 Minor 修完、以 B 收（Major＝跨模組 id 守衛殘留，整合期 A 解）；共 4 前端模組待整合 | 💤 待命 |
| **Lane-I 基礎設施** | 🔴🔴 金鑰暴露事件（compose config 印出 key）→已清 infra/.env、OCR 退 stub；OCR 第3輪 FAIL（重試漏算 Critical＋定價未綁）→QF-20 止損待 Wilson | 🔴 止損待命 |
| **G FHIR-IG** | IG 官方 L2 收工（66/66） | 💤 待命 |
| **R 可靠性** | 整條收束 | 💤 待命（live 待部署階段） |

**一句話**：評估前端＋OCR 金流修都做完自測、送 Codex 複審（背景跑）；p0b M3 待我親驗。**沒做完、正在審。**

---

## 📍 下一里程碑
兩個 Codex 大審回來 → 控制者親驗升綠 → OCR 真辨識（**需 Wilson 先給 Gemini 月費上限**才啟用）。

## 🔴 等 Wilson（碰到才停）
- 🔴🔴 **立即撤銷+輪替 Gemini 金鑰**（Google console；暴露於 compose config 工具輸出；**此 key 也是 Starship 在用的、輪替後要同步更新 Starship**）
- 🔴 OCR 真接線＝暫停：成本控制改走「Google Cloud 帳單側硬 quota/budget 綁 key」(成熟層)＋驗證現行 Gemini 定價＋金鑰改 docker secrets 注入——待你定
- **AGENTS.md 文件索引指標**（L 閘，回「授權登記」即補）
- 24h 獨立稽核授權(task_88ac696b)、自訂資源物理表示/切換窗口授權(p0 提)
- Batch7-8 申報/薪資（金流紅線）、官方政府碼表來源、配色(A/B)、後端安全可選收尾

## 圖例
🛠️ 施工中 ｜ ⏳ 審查/驗證中 ｜ 💤 待命 ｜ ✅ 完成升綠 ｜ 🔴 卡住/等人
