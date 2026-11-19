# CR-18 Round 2.1（pii-unmask 解密授權）集中對抗審記錄｜判定：退修

- **日期**：2026-11-19（台北）
- **被審**：commit `bc20863`，`backend/src/deid/pii-unmask.service.ts`＋`backend/test/pii-unmask.spec.ts`（Lane-G 寫）
- **審查方式**：控制者親複驗（tsc0、jest pii-unmask 14/14 exit0）＋同廠牌子代理紅隊對抗審（QF-18 高風險 L 邊界集中審；Codex 待修＝記異質審債）＋控制者獨立複現關鍵項。
- **判定**：**退修**（不予最終收下）。F1 Critical＋多個 Major 須修。

## 獨立複現狀態（QF-14：採納前複現）
| 編號 | 嚴重度 | 項目 | 控制者複現 |
|---|---|---|---|
| F1 | 🔴 Critical | patient-scope target `patient` 省略(undefined)→跳過跨住民比對→fail-OPEN（:146） | ✅ 我自審先標、對抗審證實、追分支確認 |
| F2 | 🟠 Major | requireAdmin 經 scopesAllow 不看 level 且吃 `*`→`user/*.c`、`patient/PiiUnmaskAssignment.c` 等皆可當管理人（升級） | ✅ 讀 scope.ts:68-72 確認無 level 檢查、萬用命中 |
| F3 | 🟠 Major | 無職責分離：管理人可自派 pii-unmask 再自解；decide 不要求讀 scope | ✅ 讀 assign:87-97／decide:139-149 確認 |
| F4 | 🟠 Major | authorizeUnmask 為諮詢式回布林，遮罩/稽核仰賴呼叫端誠實 | ✅ 讀 116-124 確認＝接線契約風險 |
| F5 | 🟠 Major | 14 測漏測 F1 省略住民路徑＝最危險閘假綠 | ✅ grep 無對應測、14 測皆顯式傳住民 |
| F6 | 🟡 Minor | user-level 被指派者可解全租戶每位住民（僅租戶＋指派兩閘） | ✅ decide user-level 不進 patient 分支 |
| F7 | 🟡 Minor | deny 一律 INSUFFICIENT_SCOPE，未用既有 CROSS_PATIENT/MISSING_PATIENT_CONTEXT 專屬碼 | ✅ 讀 130 確認 |
| F8/F9 | ⚪ Nit | revoke 不存在指派仍記稽核；principal↔subject 命名空間隱含契約 | 合理，接線前處理 |

## 安全確認（非漏洞）
- 跨租戶指派/撤銷：`resolveSameTenant` 指定他租戶→403 CROSS_TENANT；assignments 以 tenant 為鍵、isAssigned 以 ctx.tenant 查→A 不外洩到 B。邊界正確、測試有鑑別力。
- 缺 subject/tenant/scope/空 principal：皆 fail-closed，無預設放行（唯一 fail-open 例外＝F1）。
- 測試整體有真鑑別力（真 in-memory sink、真 scope 解析、assign 前後＋跨租戶陰性對照），**無測試替身塌縮造假綠**（除 F5 漏測）。

## 處置路由
**A. Lane-G 本輪必修（correctness，deid 域，不改 auth/tenant-authz）**：
- F1：移除 `patient !== undefined` 放行護欄→patient-scope 下省略或不符一律拒。
- F2：requireAdmin 自行逐 scope 檢查 level∈{user,system} 且 resourceType 精確＝PiiUnmaskAssignment、禁萬用。
- F5：補 F1/F2 陰性對照測。
- F7：deny 按 reason 對應專屬穩定碼。
- F4：解密＋稽核綁單一入口的契約（R2.2/2.3 transform 與我讀路徑接線遵守）。

**B. Wilson 政策紅線裁示（存取控管，不自行決定）**：
- F3 自派 SoD：是否允許管理人自我指派 pii-unmask？
- F6 user-level 曝險：被指派的 user-level 主體可解「本租戶全住民」PII 是否 by-design 接受？

> 本記錄：對抗審為子代理產出、控制者已獨立複現關鍵項後採納；全程唯讀未改原始碼。
