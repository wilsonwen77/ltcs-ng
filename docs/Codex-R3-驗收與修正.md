# Codex 第三輪（審 PoC 程式）+ Claude 複驗與「過度宣稱」修正

> 2026-10-22 ｜ Codex(gpt-5.6,只讀) 實際跑碼審查 ｜ Claude 獨立複驗 ｜ 收據 `scratchpad/codex_review3_out.txt`
> **判定：退修，不可進 P0 規格凍結。**

## ⚠️ 修正我方上一份「過度宣稱」（誠實紀律）
`docs/P0-PoC-驗收報告.md` 寫「C-01 跨租戶 PoC 證明 ✅」——**此宣稱過度**。原因：該 32 綠測試是**寫後端碼的代理自己寫的**(作者驗自己的高風險工作，違 QF-06)，只覆蓋 happy-path。非作者 Codex 一跑就抓到**可重現的繞過**。→ C-01 降級為 **🔴 有可重現繞過、退修**。這正是異質審查的價值。

## Claude 複驗確認的 Critical（我親測）
| # | Codex 發現 | 我複驗 | 判定 |
|---|---|---|---|
| C-程1 | HAPI 直接對 host 暴露(8081)，匿名繞過 BFF | `curl 127.0.0.1:8081/fhir/metadata` 匿名 **200** | ✅屬實(嚴重) |
| C-程2 | `patient/*` scope 未綁 launch 病人，可讀同機構他人 | 讀 `scope.ts:68`：`scopesAllow` 只比型別+動作、無病人綁定 | ✅屬實 |
| M-程1 | 雙 tenant 標籤 + 巢狀 Bundle 可繞過 | Codex 重現 `dual_tag=BYPASS / nested_bundle=BYPASS`；`tenant-authz.ts:19/53` 只取第一標籤、Bundle 只走一層 | ✅邏輯確認 |

## 其餘程式層發現（Codex，採納）
- 寫入端 tenant 強制**不存在**(只做了 read/search/export/history)；`$export` 不符 FHIR Bulk Data 協定；SMART 用**公開 HS256 共用密鑰可偽造**；C-02 **仍 in-memory**非 durable、BullMQ 本質 at-least-once、idempotency key 未含 tenant；scheduler **已報就略過→停機跨期限會漏報逾期**；自家 IG 是 `logical model`**不能直接當 HAPI REST 資源**且 tenant 字串與 `meta.security` 不一致；CodeSystem code 用序號**插入/重排會跑號**；前端**顯示真實姓名**、失敗自動退回 mock(fail-open)、token 存 localStorage。

## M-01~M-06 收斂
M-01 部分／M-02 部分／M-03 部分(僅規格)／**M-04 未收斂**／**M-05 未收斂**／M-06 部分。

## 進 P0 凍結前 11 項可執行驗收（Codex，採納為 P0 Gate）
1 切斷 HAPI 旁路(匿名一律 401/403/拒連)｜2 真 HAPI 授權矩陣(零 todo，含 chained/_has/include/revinclude/多頁/history/transaction)｜3 病人範圍 403｜4 寫入端 tenant 強制｜5 SMART 非對稱簽章+JWKS(擋 alg=none/HS-RS 混淆)｜6 真 Bulk Data(202/poll/manifest)｜7 可靠性真 store+kill-worker 測試｜8 正確宣告 at-least-once/下游原子 dedupe｜9 補掃與時間邊界測試｜10 IG 物理表示決定+官方 validator+code 穩定測試｜11 前端 fail-closed、角色化遮罩 E2E。

## 需 Wilson 決定（凍結前）
**Incident/StaffingRuleVersion/PayrollRun 的物理表示**：走 `Basic`+profile+extension(可攜、建議) vs 伺服器專屬 custom resource(HAPI 客製、不可攜)。

## 結論與下一步
退修。**先封 HAPI 旁路 + patient scope 兩個 Critical**，再建真 HAPI/Redis 的 11 項驗收矩陣，全過且零 todo 才進凍結複審。
