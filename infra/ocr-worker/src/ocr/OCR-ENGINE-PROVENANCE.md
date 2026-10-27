# 地端 OCR 引擎與模型來源記錄（task B 第 2 段）

> 落檔：2026-10-28｜寫者：Lane-R｜依封包「記套件版本+integrity、模型來源 URL+sha256、快取本機」。
> 地端紅線：推論全程本機 CPU；影像/原文絕不外送。以下「對外網路」僅限【引擎 npm 安裝 + 模型下載】＝封包允許。

## 引擎套件

| 套件 | 版本（pin exact） | integrity |
|---|---|---|
| tesseract.js | 7.0.0 | sha512-exPBkd+z+wM1BuMkx/Bjv43OeLBxhL5kKWsz/9JY+DXcXdiBjiAch0V49QR3oAJqCaL5qURE0vx9Eo+G5YE7mA== |

安裝於乾淨基礎 commit `d2c6009`（bullmq 5.81.5 / ioredis 5.11.1）之上；`npm install --save-exact tesseract.js`，added 13 packages。

## 語言模型（traineddata）

來源 base：`https://tessdata.projectnaptha.com/4.0.0`。`TesseractLocalEngine.DEFAULT_LANG_PATH` 釘到此 base（取代 v7 未設 langPath 時抓 jsDelivr best_int 的預設，Codex P1-4）。⚠️【重要】**釘 URL 只固定「從哪抓」、不保證「抓到的內容＝下表 sha256」**（URL 內容可變、且 tesseract.js 可能先讀本機 cache）；要讓【執行期模型＝下表 sha256】**必須**改走下節「執行期完整性驗證」（傳 modelIntegrity＋cacheMethod none）。快取本機 `.ocr-models/`（gitignore，不入 repo）。

| 語言 | URL | bytes | sha256 |
|---|---|---|---|
| eng | https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz | 10923060 | ed350f3752f81ee8f38769edc14d92d997dababe23b565c59879372cc46a2468 |
| chi_tra | https://tessdata.projectnaptha.com/4.0.0/chi_tra.traineddata.gz | 27120340 | 67a4357a69810bf1596e801cd95299e073030cacb0899e78d9923d2fa1185704 |

引擎預設語言＝`chi_tra+eng`（繁中藥名＋拉丁字母/劑量數字）。模型下載一次後離線重用；推論不再對外。

### 執行期完整性驗證（Codex P1-4，正式部署用）

釘 URL 不等於釘內容。`TesseractLocalEngine` 支援 `modelIntegrity={ dir, sha256 }`：createWorker【前】逐語言讀本機
`<lang>.traineddata.gz`、算 sha256 與下表比對，缺檔/不符即 **fail-closed 擲 LTCS-OCR-029、不辨識**，並以該本機目錄為 langPath（離線）。
**正式部署必須傳入 `modelIntegrity`**（dir＝本機模型目錄如 `.ocr-models/`，sha256＝下表值），才能宣稱「執行期模型＝已記錄 sha256」。
未傳時僅釘 URL（內容未綁定）＝dev 便利。負向測試（竄改/缺檔→LTCS-OCR-029）見 test/tesseract-smoke.test.ts。

## 依賴安全（誠實揭露）

`npm audit`：6 項（3 moderate / 1 high / 2 critical）——**全部位於既有 dev 測試鏈**（vitest 2.1.8 → vite / esbuild / tinypool / @vitest/mocker），**非 tesseract.js**（tesseract.js@7.0.0 本身無列）。屬 dev-only、不進正式產物，且先於本任務存在。未自行 `npm audit fix --force`（會升級 vitest＝動既有依賴/超出範圍）＝列殘留待專案層決定升級。

## 殘留

- 真實藥袋/處方箋【準度】須以真樣本評測：合成點陣數字圖 smoke 僅證「引擎本機運作＋端到端接通」，非準度基準（實測合成「500123」→「15」，conf 0.35，屬合成字型預期）。
- 效能：目前每次 recognize 建/terminate worker（記憶體安全優先）；高吞吐可改長駐 worker 池。
- dev 測試鏈 audit 升級（見上）。
