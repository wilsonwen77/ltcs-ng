# P0 PoC 驗收報告（Claude 獨立複驗）

> 2026-10-22 10:08 台北 ｜ 4 子代理聯合開發 ＋ Claude 逐一親跑驗證 ｜ 依據 `SPEC-BASELINE.md`
> 狀態：**P0 PoC 完成；Codex 兩個 Critical 已 PoC 證明**（規格仍未凍結，待第三輪 Codex）

## 一、交付與我方親測結果（非轉述）
| 元件 | 交付 | 我親跑的驗證 | 判定 |
|---|---|---|---|
| **infra + FHIR 核心** | HAPI+PG+Redis(docker) | `curl /fhir/metadata` → **200、R4.0.1、HAPI 7.4.0、146 型別** | ✅ |
| **後端 BFF + 租戶隔離** | NestJS、SMART v2、C-01 逐物件授權 | `npm test` → **32 passed/1 todo/0 fail**；跨租戶 read/search/_include/export/history 全 403；leaky 下游也擋 | ✅ |
| **前端 個案 PoC** | React+Vite、個案清單/詳情縱向切片 | build 過、`dist/index.html` 落檔、去敏顯示、床邊大按鈕/無障礙 | ✅ |
| **可靠性骨幹** | scheduler+outbox+retry/DLQ | `npm test` → **11 passed/2 skipped**；補訊補回、申報冪等、DLQ、crash 復原 | ✅ |
| **自家 FHIR IG** | 代碼表→術語、custom resource | **30 CodeSystem+30 ValueSet(253 概念)**、6 custom resource 皆標「不可攜/非標準」 | ✅ |

## 二、Codex 兩個 Critical — PoC 證明狀態
- **C-01 多租戶越權（最硬）**：✅ **PoC 證明**。後端不靠 compartment，改**伺服器端逐物件授權**；用 leaky 下游故意外洩 A+B，BFF 逐筆攔下，四種帳號跨租戶一律 403（我親跑全綠）。＝QF「故意違規被擋」實證。過程還先紅後綠抓到真 `$export` 漏洞並修復。
- **C-02 期限/生命安全告警不能只靠 Subscription**：✅ **PoC 證明**。改 **durable scheduler + outbox + retry/DLQ**；證照到期、通報期限倒數兩個 timer job；驗「Subscription 漏訊可被 scheduler 補回」「申報逾時只送一次(冪等)」。

## 三、殘留（未完成/待辦，誠實列）
🔴 **規格未凍結**——Codex 第二輪退修，兩 Critical 雖 PoC 證明，仍需第三輪複審確認其餘 Major(M-01~M-06) 收斂後才凍結。
🔴 `tw.iii.ltc#1.1.0` IG 未安裝(公開 registry 404)→ profile 驗證阻塞，待官方 tarball。
🔴 scheduler/outbox 來源仍 in-memory，未接真 FHIR store；flag 未寫回 FHIR Flag/Communication。
🔴 代碼 `<Table>-NN` 為 PoC 佔位，正式須對映政府/TW LTC IG 官方碼＋ConceptMap＋跑官方 validator。
🟡 後端：chained search e2e(todo)、真 HAPI 整合測試、寫入端租戶強制、HS256→JWKS/break-glass、`npm audit` 59 項(多 devDeps)。
🟡 前端：SMART PKCE 正式流程、eMAR/語音/家屬 App 未實作、無自動化 E2E。
🟡 IG lock sha256 待補；Redis 升 ≥5 才能跑 BullMQ 整合測試。
🟡 **monorepo 安裝策略**：workspace hoist 造成各元件 node_modules 互相清掉（我以 `--workspaces=false` 就地安裝才跑通），建議改 pnpm 或固定安裝流程。
🟠 **範圍外副作用(代理4 已揭露)**：`npm i` 更新了根 `package-lock.json`(workspace 必然行為)，未改根 package.json 與他組原始碼。
🔴 heterogeneous review(Codex/Grok)對本 PoC 程式本身尚未執行(僅對規格)。

## 四、下一步
1. 交 **Codex 第三輪**：複審 v2.1 Major 收斂 + 本 PoC 程式。
2. 取得 `tw.iii.ltc` IG tarball → 實裝 → 重跑 profile 驗證。
3. 決定 FHIR server 最終選型(HAPI 開源 vs Aidbox/Medplum)。
4. 補 chained search / 真 HAPI 整合 / 寫入端租戶強制。
