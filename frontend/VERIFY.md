# frontend 驗證紀錄 (VERIFY.md)

> 專案：LTCS-NG P0 PoC 前端 ｜ 記錄時間：2026-10-22 台北
> 技術棧：React 18 + TypeScript 5.6 + Vite 5 ｜ 僅動 `frontend/` 目錄

## 一、如何啟動

```bash
cd D:/life/ltcs-ng/frontend
npm install          # 首次
npm run dev          # 開發 http://localhost:5173
npm run build        # 產出 dist/（tsc -b + vite build）
npm run preview      # 預覽 build 結果
```

- 預設走 mock 假資料，**後端 BFF 未起也能完整跑**（登入 + 個案清單 + 詳情）。
- API 設定化：`.env.example` → 複製為 `.env` 可覆寫 `VITE_API_BASE`、`VITE_USE_MOCK`、`VITE_PROXY_TARGET`。

## 二、資料來源策略（設定化 + fallback）

| `VITE_USE_MOCK` | 行為 |
|---|---|
| `auto`（預設） | 先打後端 FHIR；連不上自動 fallback 到本機 mock，UI 顯示「示範資料」黃標 |
| `true` | 強制 mock，不打網路 |
| `false` | 僅後端，連不上即報錯（整合測試用，不 fallback） |

- 後端路徑：`GET {API_BASE}/fhir/Patient`、`GET {API_BASE}/fhir/Observation?subject=Patient/{id}`，回傳 FHIR Bundle，由 `src/api/fhir.ts` 映射為領域模型。
- mock 假資料：`src/mock/cases.json`，9 筆，平均分布於三子系統（居家/日照/住宿）。

## 三、建置驗證結果

| 項目 | 指令 | 結果 |
|---|---|---|
| 依賴安裝 | `npm install` | 🟢 added 80 packages |
| 型別檢查 + 建置 | `npm run build`（`tsc --noEmit && vite build`） | 🟢 46 modules transformed，built in ~1.3s |
| 產出 | `dist/index.html` + `assets/*.css,*.js` | 🟢 js 185 kB (gzip 61 kB) |
| 執行煙霧測試 | `npm run preview`（port 4321）+ curl | 🟢 HTTP 200、title/asset 正常 |

> 以上為本機實際執行輸出（node v24.14.1 / npm 11.11.0）。

## 四、個案管理縱向切片涵蓋

- 🟢 登入頁（SMART/OIDC stub：角色 + 租戶，後端未起用本機 stub session）
- 🟢 App 殼：頂部導覽 + 角色化首頁 + 三子系統 tab 切換
- 🟢 個案清單：姓名去敏（姓＋○）/床號/CMS 等級/狀態標籤 + 搜尋
- 🟢 個案詳情：基本資料 + 病史摘要 + 最近評估（FHIR Observation：CMS、巴氏量表、血壓、體溫）
- 🟢 FHIR Patient/Observation → 領域模型映射層（真實後端路徑）

## 五、隱私處理（北極星紅線：禁個資外洩）

- 來源 `cases.json` 的 `planBrief` 自由文字內含真實姓名（如「吳明德」「董芊卉」），**未複製**。
- mock 僅保留結構化去敏欄位，姓名改為「姓＋○○」遮罩，評估值為合成安全值。

## 六、無障礙 / UI 原則落實

- 行動優先 RWD：單欄 → 640px 雙欄 → 900px 三欄。
- 大按鈕：最小觸控目標 48px，床邊主按鈕 54px。
- 無障礙：`lang="zh-Hant"`、`aria-label`/`role`/`aria-selected`、`:focus-visible` 明顯焦點框、色彩對比朝 WCAG 2.2 AA（深綠/白 > 7:1）、`prefers-reduced-motion`、深色模式。

## 七、殘留 TODO（🔴/🟠）

- 🔴 SMART on FHIR 正式流程（authorization code + PKCE）尚為 stub，待後端 `/auth` 就緒串接。
- 🔴 多租戶逐物件授權為後端責任；前端僅帶 tenant 於 session，未驗證跨租戶隔離（屬 backend PoC 驗收項）。
- 🟠 Patient/Observation 的 subsystem/床號目前以自訂 extension 承載，待 conformance 基線（CapabilityStatement）凍結後對齊。
- 🟠 床邊語音紀錄、掃碼給藥(eMAR)、告警閉環、家屬 App 僅於首頁留入口（標「規劃中」），未實作。
- 🟠 BrowserRouter 深層連結於 `vite preview`/靜態部署需 SPA fallback（dev 無礙）。
- 🟠 尚未加自動化測試（單元/E2E）；本輪以建置通過 + 手動路徑為證。
