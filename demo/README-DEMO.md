# 🔵 LTCS-NG 本機可試用 Demo（純假資料）

> 目的：讓人能在本機**登入 → 點過核心流程 → 看到資料**，體驗 ltcs-ng 長照系統。
> 一切為**假資料、本機、dev 模式**；不連真 HAPI／真 IdP／真申報金流（皆延後）。

---

## 一、怎麼啟動（兩個終端機，repo 根目錄 `D:\life\ltcs-ng`）

**終端機 1 — 後端（記憶體 FHIR，埠 3011）**
```powershell
.\demo\start-backend.ps1
```
看到 `🔵 LTCS-NG DEMO BFF（記憶體 FHIR，純假資料）listening on :3011` 即就緒。

**終端機 2 — 前端（Vite，埠 5173）**
```powershell
.\demo\start-frontend.ps1
```
看到 `Local: http://localhost:5173/` 即就緒。

**瀏覽器開：** http://localhost:5173

> 等價手動指令（若不想用腳本）：
> - 後端：`cd backend` →（設 `NODE_ENV=development DEID_ENABLED=false SESSION_COOKIE_SECURE=false PORT=3011 LTCS_FIELD_KEK=<base64 32B> LTCS_FIELD_BLIND_INDEX_KEY=<base64 32B> TS_NODE_TRANSPILE_ONLY=1`）→ `npx ts-node --project tsconfig.demo.json demo/main-demo.ts`
> - 前端：`cd frontend` →（設 `VITE_PROXY_TARGET=http://localhost:3011`）→ `npx vite --port 5173 --strictPort`

---

## 二、怎麼試用（登入 → 核心流程）

1. **登入**：租戶選 `tenant-A（示範集團 A）`、角色任選（建議「督導/主管」或「照服員」）→ 按「登入」。
   - （dev 登入：前端走 `/auth/dev-token`→`/auth/session` 換 httpOnly cookie；僅本機 loopback 可用。）
2. **個案清單**（頂欄「個案」）：看 3 位示範住民（姓名去敏為 陳○○/林○○/王○○，女粉男藍）。
3. **開案→評估→照護計畫→排班**（頂欄「新增個案」或 `/intake`）：
   - 填基本資料＋服務型態＋CMS 等級 → 送出 → **自動進評估**（巴氏量表＋CMS＋身障程度）→ 送出 → **自動進照護計畫**（計畫標題＋目標＋勾選照護團隊）→ 送出 → **自動進排班**（日期/時間/人員/交班備註）→ 送出。
   - 每步皆真寫入後端記憶體 FHIR，導頁用後端回傳的住民 id。
4. **床邊服務／交班**：個案流程的後續頁（`/cases/<id>/service-records`、`/cases/<id>/handovers`）可登錄照護活動與交班。
5. **計價試算**（`/charge-estimate`）：選 CMS 等級／戶別／給付碼×次數 → 「加入」→「試算」→ 後端用官方值算月額度、部分負擔自付、政府補助、超額自費、剩餘額度。
6. **規範查詢**（`/charge-reference`）：即時查 69 筆官方長照給付碼單價（一般價／原民離島價）與四包錢費率。
7. **儀表板**（頂欄「照護總覽」/`/dashboard`）：住民數、告警、水分/血糖/翻身、照護完成度、住民狀況分佈。

> 其餘數十個個案子頁（生命徵象、傷口、跌倒、用藥、輔具、喘息…）皆可從個案詳情或 `/cases/<id>/...` 進入。

---

## 三、Demo 限制清單（誠實揭露）

| 項目 | 狀態 | 說明 |
|---|---|---|
| **資料** | 🔵 純假資料 | 3 位示範住民皆虛構姓名；重啟後端即清空（記憶體 store）。 |
| **FHIR 儲存** | 🟡 記憶體替身 | 用測試的 `FakeFhirStore`（延用為 `DemoFhirStore`），非真 HAPI。跨租戶隔離/逐物件授權仍走真後端管線。 |
| **登入** | 🟡 dev 模式 | `/auth/dev-token` 鑄 HS256 token（僅 loopback）；非真 IdP／SMART App Launch。正式環境此端點 404。 |
| **權限 scope** | 🟡 demo 放寬 | demo 後端把 dev 登入的 `user/*.rs` 升級為 `user/*.cruds`，讓寫入流程點得動（正式由 IdP 配 scope）。 |
| **排班送出 `/schedule`** | 🟡 demo shim | 真後端此契約**未實作**（前端 `schedule.ts` 自註「worker-b 契約未定」）。demo 後端提供最小 shim 建 Appointment、回 `{created,scheduleId}`，未走完整 SMART scope enforcement。 |
| **欄位級加密** | 🟡 臨時金鑰 | 啟動時產臨時 `LTCS_FIELD_KEK`（AES-256-GCM），重啟即換、不持久化。 |
| **去識別(deid)** | 🟡 關閉 | demo 設 `DEID_ENABLED=false`（假資料免自由文字去識別的 fail-closed 需求）；前端姓名顯示遮罩仍開。 |
| **真申報／金流／薪資** | 🔴 未接（紅線） | 計價為「試算」、不送件、不扣額度、不寫申報；官方金額/碼表待官方正本＋人工覆核。 |
| **真 HAPI／Keycloak／正式部署** | 🔴 延後 | demo 不需要；正式上線另案。 |

---

## 四、新增檔案（本 demo 只新增、未改既有 src/前端）

```
backend/demo/demo-seed.ts        # 3 住民 + 觀測值 + 人員（純假資料種子）
backend/demo/demo-fhir-store.ts  # 延用 FakeFhirStore，只把新建 id 改純數字（對齊真 HAPI、通過前端 id 守衛）
backend/demo/main-demo.ts        # demo 啟動器：覆寫 FHIR_CLIENT 為記憶體 store + scope 升級 + /schedule shim
backend/tsconfig.demo.json       # 供 ts-node 跑 demo（含 src+test+demo）
demo/start-backend.ps1           # 後端啟動腳本（埠 3011）
demo/start-frontend.ps1          # 前端啟動腳本（埠 5173，proxy→3011）
demo/start-demo-serve.ps1        # 單一來源 LAN 啟動：前端 build + 後端同源服務、綁 0.0.0.0（內網可達）；-Watchdog 模式供排程自檢重拉
backend/demo/serve-routing.ts    # serve 模式 SPA fallback 路由判斷（純函式，有測試）
demo/README-DEMO.md              # 本檔
```

---

## 五、單一來源 LAN 試用（同一網址出 SPA + API，內網可達）

> 給「要在本機或同網段其他機器用瀏覽器打開」的情境。非公網：不接 Cloudflare、不動 DNS、不要 TLS 憑證、不連任何外部服務；仍為純假資料。

**一個終端機（repo 根目錄）：**
```powershell
.\demo\start-demo-serve.ps1            # 預設埠 4173；dist 不存在時自動 build
# .\demo\start-demo-serve.ps1 -Build    # 強制重新 build 前端
# .\demo\start-demo-serve.ps1 -Port 8080
```
啟動後腳本會印出可開的網址（本機 `http://127.0.0.1:<port>/` 與各 LAN IP）。健康點：`GET /api/health` 回 200。

做法：前端出 production build（非 PROD 建置，保留 dev-token 登入；`VITE_DEFAULT_LANG=en` 預設英文、`VITE_DEMO_BANNER=1` 顯示 DEMO 橫幅）；後端 `main-demo.ts` 在 `DEMO_SERVE_DIST` 設定時 `setGlobalPrefix('api')`＋靜態服務 `frontend/dist`＋SPA fallback，綁 `0.0.0.0`。`CORS_ALLOWED_ORIGINS` 由腳本自動帶入 localhost／各 LAN IP（session 端點 CSRF 防護只收清單內 Origin）。

---

## 六、開機保活 ＋ 防火牆（內網，已建置、可逆）

> Wilson 2026-12-17 本人授權「A」後建置。皆為**本機／內網**設定，**不碰公網／DNS／憑證**，可一鍵還原。

**① 開機自動保活（Windows 排程 `LTCS-NG-Demo-Serve`）**
- 觸發：登入時啟動 ＋ 每 3 分鐘自檢；呼叫 `start-demo-serve.ps1 -Watchdog -Port 4173`。
- `-Watchdog`：若 4173 已在聽就什麼都不做；沒在聽才以隱藏視窗、脫離本工作階段的方式重新拉起 serve。所以**重開機登入後自動起、服務掛掉幾分鐘內自動重拉**。
- 以目前使用者（互動權杖、最低權限）執行，不需密碼、不以 SYSTEM 常駐。
- ⚠️ 限制：是「**登入後**」自動起（非登入前的無人值守開機）；無人登入時不會對外聽埠，較安全。
- 查詢：`schtasks /query /tn LTCS-NG-Demo-Serve /v /fo LIST`
- **還原（移除保活）**：`Unregister-ScheduledTask -TaskName 'LTCS-NG-Demo-Serve' -Confirm:$false`

**② 防火牆 inbound（規則 `LTCS-NG Demo 4173 (LAN only)`）**
- TCP 4173、Inbound、Allow、**Profile=Private,Domain（絕不 Public）**；供同網段手機/別台開那些 LAN 網址。
- 查詢：`Get-NetFirewallRule -DisplayName 'LTCS-NG Demo 4173 (LAN only)' | Get-NetFirewallPortFilter`
- **還原（關埠）**：`Remove-NetFirewallRule -DisplayName 'LTCS-NG Demo 4173 (LAN only)'`

> 建立指令本身需系統管理員權限（已於授權後執行）。移除同理。兩者移除後即回到「只手動前景跑、僅本機可連」的狀態。
