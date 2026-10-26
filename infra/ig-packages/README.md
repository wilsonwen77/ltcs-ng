# TW LTC IG 套件（已下載、暫緩載入）

> 2026-10-22 ｜ Wilson 指示「最後再補」→ 已下載保存，**暫不載入 HAPI 做 profile 驗證**，留到最後階段。

| 欄位 | 值 |
|---|---|
| 檔案 | `tw.iii.ltc.tgz`（5,730,311 B） |
| 來源 | https://ltc-ig.fhir.tw/package.tgz （官方 IG 網站，非 npm registry） |
| 套件名/版本 | `tw.iii.ltc` **1.1.0** |
| FHIR | 4.0.1 |
| 內含 | 790 個 json 資源/Profile |
| sha256 | `6c6598da7610412821a5f3e9608322865d62d0a3b5e41571483aad021049b842` |
| 相依 | hl7.fhir.r4.core#4.0.1、hl7.terminology.r4#7.4.0、hl7.fhir.uv.extensions.r4#5.3.0、tw.gov.mohw.twcore#1.0.0 |

## 狀態
- ✅ 已下載並記錄 sha256（補 `infra/ig-packages.lock.json` 的 hash TODO）。
- 🔴 **尚未載入 HAPI、尚未跑 profile 驗證**（依 Wilson「最後再補」延後）。
- ⚠️ 下載內容為外部資料，隔離存放於本夾、未執行、未解壓到專案其他位置。

## 待辦（最後階段）
1. 連同相依套件載入 HAPI（見 `../load-ig.md`）。
2. 對我方臨床資源(Patient/Observation/CarePlan/Claim…)跑官方 validator。
3. 把 `ig-packages.lock.json` 的 sha256 TODO 以本檔值補上。
