# reliability — 驗證報告 (VERIFY)

> 任務 A：可靠性骨幹（Codex C-02 + P0 必補#3）｜2026-10-22 台北
> 依據：`SPEC-BASELINE.md` §P0-3、`10_規範文件_FHIR對齊.md` §A（事件驅動四階段分離）
> 範圍：僅 `reliability/`。未碰其他目錄。

## 結論（白話）
- **做了什麼**：建好可靠性骨幹 TS 專案——(1) durable scheduler 兩個定時掃描 job（證照到期、意外通報期限倒數），(2) outbox 申報送件：**durable store = BullMQ job(Redis)**，retry/backoff/DLQ 走 BullMQ-native，下游以 RedisDedupeStore（owner-token 租約 + 成功後 commit）做**盡力一次性 + 持久重放去重**；busy 時 moveToDelayed 延後不消耗重試，避免過早進 DLQ；並實證 **kill-worker 後訊息不丟**。真正 exactly-once 仍需下游以 idempotencyKey 原子去重（已宣告、PoC 未接真下游）。
- **測試**：預設（連 docker 16379，含 bullmq/kill-worker/durable/RedisFlagStore/live-wiring/分散式鎖 整合）`npm test` = **110 passed / 0 skipped**、exit 0；`REDIS_URL` 指向不可達時 = **84 passed / 33 skipped**、exit 0（整合測試 self-skip，不假綠）。`tsc --noEmit` = 0。（含 FHIR 告警整合 fhirFlagSink 16 + reconcileToStore 12（含 M-6）；live RedisFlagStore 10；live 佈線 8：①兩租戶隔離/重掃 idempotent ②零 records 租戶仍 close-stale ③單租戶失敗隔離＋標準 AggregateError 契約 ④兩租戶皆失敗 errors=2/reports 空 ⑤runtime 正向接線 reconcileScanOnce 落 RedisFlagStore ⑥**紅線：A 租戶 close-stale 絕不關 B 租戶告警（A/B 同鍵、跨租戶零外溢）** ⑦**常駐陰性對照：壞 store（active SET 非租戶限定）同情境下會誤關 B，證⑥斷言真能抓回歸** ⑧**真 BullMQ 端到端：綁定 jobId＋隔離 queue，指定 scan job 經真 Worker→reconcileScanOnce→RedisFlagStore 落新/關舊**；**跨 process 分散式鎖 2：真·雙 process 併發→互斥 maxInflight=1＋deny-proof 無鎖=2**；**FHIR 分頁讀取器 11：分頁讀盡＋fail-closed（500/malformed/缺 next/跨來源 next/base 帶 query·fragment/302 重導向→拋；壞 schema 含 optional reportedAt 由 reconcileToStore 權威邊界拒收→store 零動作）**。）
- **異質審查**：
  - Gate7/8 經 **Codex 非作者複審四輪 R1→R4，R4 通過**（R1 claim-before-effect→R2 C-01/M-01→R3 busy 過早 DLQ→R4 通過）。
  - Gate9 經 Codex 複審 4 輪後 **模組範圍技術驗收通過（ACCEPT，限縮範圍）**：catch-up/時間邊界/相位轉換/close-stale 對帳收斂/多租戶/同 store 冪等與內容刷新均綠、零 Critical 零現行 Major。**不含**跨 process 重啟去重、FHIR Flag 持久寫回（🔴 殘留）；且 reconcile 需「完整權威快照」（🟠 FHIR 整合前提，見下）。全案 QF final gate 仍不可宣稱完成（intent targets/VERIFY 證據由控制中樞對齊）。
  - 收據與 Codex 全文在本 session 的 scratchpad（repo 外）：`LANE-R-R1-receipt.md`、`codex-*-out.txt`。
- **下一步（殘留）**：見文末；關鍵為 Redis AOF（infra lane）、DLQ 告警、BFF→FHIR 申報台帳投影（跨 lane）、Gate9 持久 FlagSink 跨重啟去重（接 FHIR Flag）。

## 為什麼要 scheduler（Codex C-02 的核心）
FHIR Subscription 只在「資源變更」時觸發，對「時間流逝型」條件（證照到期、通報期限倒數）**不會觸發**，刪除/不再符合也不通知。故可靠性不能單靠 Subscription，必須有 **durable scheduler 定時掃描 + 補回 + 告警升級**，並配 **outbox + retry/DLQ + 下游去重**，使對外送件「至少送達一次」且「下游重放不重複生效」（真正 exactly-once 仍需下游原子去重，見下）。

## 元件
| 元件 | 路徑 | 說明 |
|---|---|---|
| Clock 抽象 | `src/domain/clock.ts` | SystemClock / FakeClock，時間邏輯可決定性測試 |
| 證照到期掃描 | `src/domain/scheduler/licenseExpiryScan.ts` | timer job #1；窗內到期→warning，已逾期→critical |
| 意外通報期限 | `src/domain/scheduler/incidentDeadlineScan.ts` | timer job #2；接近期限→warning，逾期→critical（升級） |
| 補掃/對帳 | `src/domain/scheduler/reconciler.ts` | 一次跑完兩 job，回報新增 flag 數 |
| Flag 去重儲存 | `src/domain/scheduler/flags.ts` | dedupeKey 冪等，重掃不重複 |
| Outbox 狀態機（參考/非 BullMQ 備援） | `src/domain/outbox/processor.ts` | 純狀態機 pending→sending→confirmed/failed→retry→dead(DLQ)；單元測試用；**BullMQ runtime 不驅動它**（見下） |
| Outbox 儲存（單元測試用） | `src/domain/outbox/store.ts` | in-memory；prod 對應不可變申報台帳 |
| BullMQ 傳輸 + durable store | `src/runtime/bullmq/*` | 真 Redis 執行層；**outbox durable store = BullMQ job 本身**；retry/backoff/DLQ=BullMQ-native(attempts+failed set)；repeatable scan job |
| 下游去重 | `src/runtime/bullmq/dedupeStore.ts` | RedisDedupeStore：owner-token 短租約 acquire + 效果成功才 commit；runDownstreamOnce 安全序列；busy 丟例外→createDedupedOutboxWorker 以 moveToDelayed 延後重試(不消耗 attempts、不過早進 DLQ) |
| 示範 runtime | `src/runtime/index.ts` | 以 BullMQ durable job + runDownstreamOnce 串起 scheduler + outbox（demo 送件） |

## 測試對應（SPEC 要求兩條）
| SPEC 要求 | 測試檔 / 案例 | 結果 |
|---|---|---|
| **Subscription 漏訊可被 scheduler 補回** | `test/scheduler.reconcile.test.ts`「到期證照無人發 Flag，掃描後補回」 | ✅ PASS |
| scheduler 冪等（重掃不重複） | 同檔「重複掃描不產生重複 Flag」 | ✅ PASS |
| 意外通報期限倒數 + 逾期升級 | 同檔「接近期限 warning，逾期升級 critical（各一次）」 | ✅ PASS |
| 已通報不再告警 | 同檔「已通報的事件不再告警」 | ✅ PASS |
| **申報逾時只送一次（冪等）** | `test/outbox.idempotent.test.ts`「ack 遺失後重送，下游冪等去重，實際只送一次」 | ✅ PASS |
| crash 復原（卡 sending 逾時回收重送，仍一次） | 同檔「crash 復原」 | ✅ PASS |
| 來源端重複 enqueue 防重 | 同檔「相同 idempotencyKey 只建立一筆」 | ✅ PASS |
| retry/DLQ：重試到上限進死信 | `test/retry-dlq.test.ts`「retryable 重試到上限後進 DLQ」 | ✅ PASS |
| 非可重試即進 DLQ | 同檔「non-retryable 第一次即進 DLQ」 | ✅ PASS |
| 例外視為可重試 | 同檔「thrown exception 視為 retryable」 | ✅ PASS |
| BullMQ+Redis 真傳輸 jobId 去重 | `test/bullmq.integration.test.ts` | ✅ PASS（Redis 16379；無 Redis 時 skip） |
| **kill-worker 後訊息不丟（生效前被殺）** | `test/kill-worker.integration.test.ts`「殺在生效前」 | ✅ PASS |
| **持租約者當機不被當完成（C-01）** | 同檔「持租約者當機…效果=1」 | ✅ PASS |
| **下游去重擋重放（生效後被殺）** | 同檔「效果已 commit 後才殺…效果仍=1」 | ✅ PASS |

## 實際輸出
> ⚠️ 權威數字見本檔最上方「測試」行（目前 **97 passed / 0 skipped**；不可達 **73 passed / 30 skipped**；tsc=0）。
> 下方區塊為【早期輪次歷史快照（55/10、61/0）】，保留作演進紀錄，**非現況**；逐輪新增測試（fhirFlagSink/reconcileToStore/
> redisFlagStore/live-wiring 等）後數字已成長至上方權威值。
```
（歷史快照）REDIS_URL 不可達時 self-skip：
 ✓ domain：retry-dlq(3) outbox.idempotent(5) scheduler.reconcile(8) gate9-catchup-boundary(16)
 ✓ connection(8) startup(4) runtime-main(2)
 ✓ fhirFlagSink(7) reconcileToStore(3)
 ↓ bullmq.integration / kill-worker / durable-store（整合，self-skip）
      Tests  55 passed | 10 skipped (65)   ← 歷史；現為 73 passed / 30 skipped
```
`npm run typecheck`（tsc --noEmit）：零錯誤。
（歷史快照）預設全套 **61 passed / 0 skipped** ← 現為 **97 passed / 0 skipped**（見最上方權威行）。
**AOF 重啟存活實證（✅ 乾淨成立，run_id 權威）**：受控實驗——確認佇列無 worker（不會消費）→ seed 一筆 BullMQ job（removeOnComplete:false）+ 純 SET key 對照 → bgrewriteaof+等≥2s → Lane-I `docker restart ltcsng-redis`（保留 infra_redisdata volume）→ verify。結果：**run_id 72177f…→b3690f…（進程真 cycle、非 uptime 歧義）**，job（`bull:ltcs-aofproof-v2:AOF-PROOF-3`，state=waiting）與純 key 皆從 AOF 重放存活。⇒ Gate7 durable 推進到「**Redis graceful 重啟後 BullMQ job 不丟**」。
（教訓：先前一度過早宣稱成立——因 uptime 讀數時間線交錯 + 我在 verify 後自行 obliterate 清掉標記——已撤回並改用 run_id 自證 + 無 worker + 純 key 對照的乾淨實驗重證。半自動腳本用後已刪、佇列已清。）
**環境 landmine（已修）**：host 16379→docker(AOF) 容器（run_id、INFO 內部 tcp_port=6379）；host 原生 6379 另有 `redis-server.exe v3.0.504`（無 AOF、BullMQ 不支援）。原本 reliability 預設 `REDIS_URL=6379` 會誤打原生——**已把預設改為 16379 + 加版本/AOF 啟動守門**（見下殘留與 connection/startup）。正式環境仍應顯式注入 REDIS_URL。

## 🟠 Skip / 持久性 說明（誠實揭露，非假綠）
- 整合測試（bullmq / kill-worker）在 Redis 不可達時由 `probeRedis()` **自動 skip**，不假綠、不讓 `npm test` 失敗；核心領域邏輯（scheduler/outbox/DLQ/冪等）不依賴 Redis，無 Redis 也全數實測。
- 🟡 **Redis 持久性**：Lane-I 已開 AOF（`appendonly=yes / everysec`）。kill-worker 證「worker 當機不丟」（in-suite）；run_id 自證的受控實驗證「Redis graceful 重啟後 BullMQ job／flag 不丟」——但此為 **ops 級 / session-local 實證（partial）**，非 in-repo fully verified：**AOF 開啟是 compose 環境設定、非 repo 強制**（啟動守門遇 AOF 關僅警告放行）。🟠 殘餘：`everysec` 硬斷電最壞丟 <1s；零遺失需 `always` 或多副本（infra 決策）；硬斷電/SIGKILL/備份還原未證。
- ✅ **預設 REDIS_URL 已修**：`connection.ts` 預設改為 `redis://127.0.0.1:16379`（對齊 compose），「沒設 env＝連對的那顆」。並新增 `inspectRedis()`＋`decideStartup()` 啟動守門：不可達/版本<5→拒啟、AOF 未開→警告（有回歸測試）。🟠 殘餘：16379 為 dev 映射埠，正式環境仍應顯式注入 `REDIS_URL`（部署對齊）。
- 🟠 整合測試一律使用隨機佇列名（`ltcs-outbox-*-<pid>-<ts>`），不碰正式預設佇列 `ltcs-outbox`，避免 REDIS_URL 指錯時 obliterate 真工作。

## 殘留 TODO（🔴/🟡）
跨 lane（需控制中樞裁示/轉交）：
- 🟡 **Redis AOF/備援**（infra lane）：worker 當機不丟已證（kill-worker 測試）；**Redis 正常 `docker restart` 不丟亦已證**
  （RF-2 fail-closed：run_id 真 cycle＋survived，見下 live 佈線 RF-2／RF-2 複驗）。**尚未證**＝硬斷電/SIGKILL/主機崩潰零遺失、
  volume 從備份還原——此三者需 infra lane（everysec 下斷電理論上可能丟最後 ≤1s 的寫入）。
- 🔴 接真 FHIR store：scheduler 掃描來源目前為 **demo inMemoryTenantReader**（runtime 已接 live per-tenant 迴圈＋RedisFlagStore，
  但 reader 仍 demo）；需改讀 FHIR（licenses←Practitioner.qualification、incidents←Incident/NotificationObligation）。
- 🔴 flag 寫回 FHIR：**runtime sink 現為持久 RedisFlagStore（非 InMemoryFlagStore；InMemoryFlagStore 僅存在於 domain 單元測試）**；
  若最終要寫回 FHIR `Flag`/`Communication` 並接「通知到人 + 回應閉環」則 sink 另接＝產品整合殘留。
- 🟠 BFF→FHIR 申報台帳投影為跨 lane 串接；本模組目前為 PoC artifact，尚未端到端整合。

本模組 R2（可凍結 intent 延後）：
- 🟡 BullMQ 送件路徑補齊 OutboxProcessor 語意 parity：non-retryable 第一次即 DLQ（UnrecoverableError）、send timeout、同 key 不同 payload 衝突、confirmed/dead 台帳。（註：BullMQ runtime 的「逾時回收」目前由 stalled 回收承擔＝kill-worker 測試已證；domain 的 reapTimeouts 另由 outbox.idempotent「crash 復原」單測。）
- 🟡 DLQ 告警/升級到人 + stalled 次數政策（maxStalledCount）+ dedupe 以業務保存期維護（目前 committed TTL 30 天）。
- 🟡 outbox 儲存改為不可變申報台帳（§2：idempotency key + 來源系統 + 交易序號 + 版本 + 撤回狀態）。

Gate9 狀態（本輪做）：
- ✅ 停機視窗 catch-up：停機 10 天、單次 reconcile 補回整段累積（license 進窗 + 2 意外逾期）、對象核對正確。
- ✅ 時間邊界：license 窗邊/==now/+1ms；incident warn 窗邊/+1ms；now==deadline（既有）。
- ✅ 對帳收斂（close-stale）：以「當前應存在的告警鍵集合」為準，關閉本模組命名空間下不在集合的既有 flag——涵蓋準時通報、相位轉換（warn→overdue、expiring→expired）、逾期補報只留 late、記錄被刪、身分(tenant/version)改變的孤兒告警（reconcile 回報 flagsResolved）。
- ✅ 多租戶：license dedupeKey 併入 tenant（修 Codex 揪的多租戶吞告警 Major）。
- 🟡 **跨 process 重啟的告警去重需持久 FlagSink**：domain 單元層 InMemoryFlagStore 的 idempotent 只在同 store 生命期內成立；**runtime 佈線已改接持久 RedisFlagStore（見下「live 佈線」，重啟存活 RF-2 實證）**。惟 single-process 層；跨 process 同租戶並發去重仍需分散式鎖（部署殘留）。若最終要寫回 FHIR `Flag`/`Communication` 另接（見上「flag 寫回」🔴）。
- 🟠 **reconcile 需「完整權威快照」**（FHIR 整合前提）：close-stale 會關閉任何未出現在 input 的 managed flag；接真 FHIR 時若逐頁/逐租戶或抓取失敗後拿部分資料就 reconcile，會誤關其他租戶/頁的有效告警。整合層須保證完整快照，或改為依 tenant/查詢範圍限定 active set 與關閉範圍（已於 reconciler.ts 註記）。

## live FlagSink 接真 Redis（P0 S4）＝single-process 完成 + 重啟存活活證（ops 級／session-local）
- 檔：`src/runtime/redisFlagStore.ts`（RedisFlagStore 實作 AsyncFlagStore，告警落 compose 內已開 AOF 的 Redis；per-tenant hash-tag 鍵 + active SET；createdAt 首見保留；drop-in 給 reconcileToStore）。
- ✅ 整合測試 5 案（真 Redis 16379）：upsert/snapshot/resolve/createdAt 保留/per-tenant 隔離/reconcileToStore 端到端 close-stale。
- 🟡 **重啟存活活證（ops 級／session-local，非 in-repo fully verified）**：RedisFlagStore 寫一筆 active flag → `docker restart ltcsng-redis`（只動 redis、保留 volume）→ flag 仍在。run_id **b3690f…→ac94cd…（進程真 cycle、非 compose no-op）**、snapshot survived=true count=1（RF-2 fail-closed 複驗見「live 佈線」）。⇒ **正常 docker restart 下存活**；惟 AOF 為環境設定、非 repo 強制，restart 存活屬 ops 級證據（詳見「live 佈線」RF-2 誠實性註）。
- ✅ **M-6 per-tenant 序列化【模組層強制】**（Lane-p0 複審）：reconcileToStore 以 in-process per-tenant 互斥序列化同租戶對帳，不靠呼叫端自律；並發同租戶測試證 snapshot maxInFlight=1（刪強制→變異轉紅實證）。
- RedisFlagStore 經 Codex 非作者複審 r1/r2/r3（REJECT）後已修：🔴→✅ **key 碰撞**（tenant+dedupeKey 皆 encodeURIComponent，+真碰撞對回歸）；🟠→✅ **resolve 原子**（單一 Lua SREM 成功才 HSET inactive）；🟠→✅ **snapshot fail-closed**（HGETALL 錯誤/hash.dedupeKey≠索引成員/status≠active 即丟，+孤兒索引回歸）；🟠→✅ **upsert 不吞錯**（檢查 multi.exec 子命令錯誤→失敗即丟，不誤報 created）；✅ 並發 resolve 常駐回歸（只一個 true）；🟠→✅ **reset 改 SCAN 清全部（含 inactive）+ glob 字元轉義**（修「tenant='a*' 的 reset 誤刪 tenant='abc'」跨租戶刪除 Major，+變異驗證回歸）。
- ✅ **RedisFlagStore single-process 模組驗收：Codex 非作者複審 r5 PASS**（single-process Critical/Major 0；reset glob Major 已關閉）。live 佈線（single-process）已於 packet-r-flagsink 接通（runtime 改接 RedisFlagStore，見下「live 佈線」）；跨 process 一致性＝部署殘留。
- 🟡 **RedisFlagStore 殘留（未做，列升級/切換窗口）**：
  - upsert `created` 旗標不精確（EXISTS 在交易外，**同 process 與跨 process 並發皆可能兩次都 created:true**）；影響小＝reconcile 不使用該回值、createdAt 由 HSETNX 保護。
  - 🔴 跨 process 一致性＝**live 啟用硬門檻**：分散式鎖須涵蓋「讀權威資料→reconcile 完成」（否則他 process 舊 snapshot 後重 upsert 仍可能被誤關）。
  - 🔴 live 佈線：runtime 接真 reader + per-tenant 迴圈 + RedisFlagStore + 分散式鎖（切換窗口；跨 process 鎖經控制中樞列「P0 不佈署、意圖不做清單」部署殘留）。
  - 維運契約：`reset` 應在「停止同租戶寫入」時執行（與 upsert 未序列化）。
  - custom prefix 含未配對 `{` 的 Cluster slot（預設 prefix 無虞）。
- ✅ **live 佈線（single-process）已接通**（packet-r-flagsink）：runtime/index.ts 的 scan worker 改用
  `reconcileAllTenants`（真 reader 介面 + per-tenant 迴圈 + RedisFlagStore 持久對帳），取代原 in-memory
  `reconcile()`；`liveReconcile.ts`（reconcileAllTenants + TenantRecordReader + inMemoryTenantReader）。
  - RF-1：整合測試 8 案（真 Redis）——①兩租戶各自落 RedisFlagStore、per-tenant 隔離、重掃 idempotent；
    ②零 records 租戶仍被 reconcile → close-stale 關閉舊告警（registry 為權威清單，不由 records 推導）；
    ③單租戶失敗不中斷其他、全輪拋【標準 AggregateError】（native `.errors` 陣列＋附 `.reports`/`.tenantErrors`）；
    ④兩租戶皆失敗 → `.errors` 收 2 筆、`.reports` 空；⑤**runtime 正向接線鎖**：`reconcileScanOnce`（index.ts 匯出、
    ＝scan worker 實際入口）寫入後，另開全新 RedisFlagStore 讀得到 flag（證 sink 為持久 Redis）；
    ⑥**紅線：A 租戶 close-stale 絕不關 B 租戶告警（A/B 同鍵、零外溢）**；⑦**常駐陰性對照（GlobalSetStore 壞 store）**；
    ⑧**真 BullMQ 端到端：以正式 factory `createScanQueue`/`createScanWorker`＋【隔離 queue】（唯一名，此 queue 只有本 job
    →效果可歸因），scan job 經真 Worker→reconcileScanOnce→RedisFlagStore 落新告警並 close-stale 舊告警（非直呼）；
    deny-proof：worker body 改 noop → 15s 內效果未收斂 → 效果斷言轉紅、exit 1（實測後還原）**。
  - 故意違規（陰性對照，實測轉紅後還原）：把 AggregateError 退回 `new Error` → ③④轉紅；把 `reconcileScanOnce`
    的 sink 退回 in-memory → ⑤轉紅（另開 RedisFlagStore 讀空）。另有 ⑥⑦ 一對的紅線陰性對照（見下）。
  - **close-stale 租戶限定安全（紅線）＝程式層結構性強制**：RedisFlagStore.snapshot() 只讀
    `ltcs:flags:active:{enc(tenant)}`、resolve() 只動該租戶的 active SET＋flag HASH，encodeURIComponent 杜絕
    key 碰撞、hash-tag 綁同 slot；reconcileToStore 的 close-stale 只掃「該 store 的租戶快照」並呼叫「該 store 的
    resolve」。證明為【常駐 in-suite，`npm test` 可重播、無需外部收據、無原始碼突變】：
    測⑥以 **A/B 完全相同的 dedupeKey**（跨租戶同鍵碰撞）實證正確碼下 B 零外溢；測⑦以子類 `GlobalSetStore`
    （唯一差別＝active SET 非租戶限定）在**完全相同情境**下實證 A 的 `resolve()` 會 SREM 掉共用 SET 成員 → B 被誤關
    （B.snapshot() 讀空），即⑥的斷言真能抓到租戶限定被拿掉的回歸。為此把 `activeSetKey()` 由 private 放寬為
    protected（僅供測試覆寫作壞 store，正常碼不變）。⚠️ 範圍＝現行預設 RedisFlagStore live path；惡意自訂 store
    可繞過 TS readonly（同 process 任意程式碼，非外部攻擊路徑）、多 replica 需跨 process 鎖（屬同租戶錯關、非跨租戶）。
  - RF-2：**經 live 佈線的重啟存活活證**（**fail-closed 可重播收據**＋proof script：side-session-notes/
    lane-r-RF-2-receipt.json、lane-r-RF-2-proof.mts；含精確 bash 命令、proof 自身 sha256、被測 source sha256）——
    reconcileAllTenants 寫入 license-expiry flag → `docker restart ltcsng-redis` → 新連線 snapshot 仍在；
    run_id **b973b7fc…→5dd54671…（真 restart cycle，非重連）**、survived=true、exit 0、at 2026-10-23T14:24Z。
    verdict PASS 僅當全部成立（upserted=1＋snapBefore 非空＋run_id 改變＋after 與 before 完全相同且非空），否則 exit 1
    （Codex r3 修 false-green）；陰性對照 `RF2_FORCE_EMPTY=1` 實測 verdict FAIL、exit 1。獨立 Docker 重播為殘留
    （Codex 審查環境無 Docker 權限，僅唯讀核對 source sha256＋現行 run_id＋AOF=yes）。
  - **RF-2 複驗（2026-10-24，Docker/volume 恢復後）**：同腳本於恢復後的 redis（named volume `infra_redisdata`→/data、
    AOF appendonlydir 齊、appendfsync=everysec）再跑一次 → run_id **0c072239…→48591097…（真 restart cycle）**、
    survived=true、checks 全 true、exit 0（at 2026-10-24T05:14Z）。確認 volume 恢復後持久仍成立。
    ⚠️ 誠實性（Codex）：RF-2 proof script/收據為 **session-local**（在 side-session-notes/，非 repo 可讀——reliability/ 刻意不留
    一次性 proof 腳本；restart 屬 ops 級、無法入 vitest）。**in-repo 真正保證的只有「RedisFlagStore 寫入 Redis」**（redisFlagStore.ts
    ＋測⑧端到端）；**AOF 開啟是 compose 環境設定、非 repo 強制**（啟動守門遇 AOF 關僅警告放行、測⑧只 probeRedis 不要求 AOF）。
    故「正常 `docker restart` 不丟」＝**session-local ops 證據（partial）**，非 repo fully verified；更不含硬斷電/SIGKILL/備份還原。
  - **RF-3 真 runtime 端到端（2026-10-24）**：live-wiring 測⑧實證「scan job 經正式 factory `createScanWorker` 建的真 BullMQ
    Worker（隔離 queue）驅動 reconcileScanOnce → RedisFlagStore」端到端：新 license 告警落、舊 managed 告警被 close-stale，皆經
    真 Redis active 集驗證（非直呼 reconcile）。deny-proof：worker body 改 noop → 15s 內效果未收斂 → 效果斷言轉紅（exit 1）。
    ＝補上 Codex 前輪 Minor「worker→helper 邊未以真 BullMQ job 驗」。
  - 🟡 **跨 process 分散式鎖＝已實作＋雙 process 實證**（`src/runtime/distributedLock.ts`：RedisDistributedLock
    SET NX PX＋Lua token 釋放、`withTenantLock`、per-tenant 鍵；接入 `reconcileAllTenants(..., lockOpts)`：取不到鎖→本輪
    skip 該租戶）。證：`distributed-lock.integration.test.ts` 真·雙 process 併發→互斥 maxInflight=1、deny-proof 無鎖=2。
    🔴 **誠實限制**：TTL 鎖為【盡力而為、非嚴格互斥】——持鎖者 STW/GC/暫停 > TTL 時鎖會過期、第二者可進，兩者可能同時進臨界區。
    嚴格正確需 fencing token（store 端拒舊 token）或單寫者基礎設施；RedisFlagStore 未檢查 fencing token＝**升級殘留**
    （Redis failover／重啟遺失 lease 同屬此類）。`withTenantLock` 的 release 失敗不再靜默吞、改記 console.error（TTL 仍會回收）。
    **已接入 `reconcileScanOnce(..., lockOpts?)`**（可選）：多 replica 時部署注入即生效；預設不注入＝single-process 無鎖。
  - 🟡 **正式 FHIR 分頁讀取器＝已實作＋假 HTTP server 實證**（`src/runtime/fhir/paginatedReader.ts`：`PaginatedTenantReader`
    implements TenantRecordReader，游標分頁讀盡；**fail-closed**：任一頁非 2xx/逾時/格式不符→拋、絕不回部分→close-stale 不執行）。
    證：`paginatedReader.test.ts`（11 案）分頁讀盡組裝、500/malformed/**缺 next/跨來源 next**→拋、整合 fail-closed→既有告警不被誤關
    （resolveCalls=0）。**完整必要欄位驗證（Codex B2）**：reconcileToStore 權威邊界現驗 license{holderRef,licenseType,expiresAt}、
    incident{subjectRef,category,occurredAt,legalDeadlineAt}（own 非空字串／有限數字），壞 schema（如 legalDeadlineAt 非數字）→拋→
    close-stale 不執行（對所有 reader 生效，非只 paginated；含 optional reportedAt/obligationVersion 提供則驗，Codex r2 B2）。
    **缺 next 欄位→拋、base 帶 query/fragment→constructor 拒、302 重導向→redirect:"error" 變錯**（Codex B1，皆 fail-closed）；next 須同源絕對 URL。
    🔴 **殘留**：①未接真 HAPI/BFF 端點（契約為簡化 Bundle-like 游標分頁；真 FHIR Bundle link.next＋認證另做）
    ②未接入 index.ts 預設（預設仍 demo inMemoryTenantReader；切 live 時由部署注入 baseUrl）
    ③🔴 **跨頁快照一致性＝live close-stale 啟用【阻擋項】（非一般優化）**：游標須代表穩定快照或帶可核對版本，否則各頁皆 200
    仍可能是「讀取期間被改動」的非一致集合→close-stale 可能誤關；上線前須由 BFF/FHIR 契約保證（Codex r2 升為 blocker）。

## BFF→FHIR 告警整合（Lane-R 側）＝P0 結構性硬化完成（QF-20 停損，Codex 7 輪）
- 檔：`src/runtime/fhir/fhirFlagSink.ts`（AsyncFlagStore + FhirFlagSink 接 Lane-B /flags）、`src/runtime/fhir/reconcileToStore.ts`（持久對帳）。
- ✅ Codex 非作者複審 7 輪逐層封死：claim 時序→body-timeout→回應 fail-closed(malformed/缺鍵/boolean/dedupeKey echo 強制)→租戶守門時序(snapshot-first)→品牌/spread/型別竄改→原型污染。**Critical 0**。
- ✅ 跨租戶隔離結構性硬化（本模組責任全做）：store.tenant 唯一真相錨、snapshot-first 寫入前驗 token 導出租戶、逐筆 record **null-prototype 副本**（對整類 Object.prototype 污染天然免疫）、tenant/id own 非空字串驗、輸入**外殼凍結 + own-array/own-complete** 守門、desired 單一真相 activeKeys。故意違規測試：混租/原型鏈 tenant/原型集合/外殼重賦值/snapshot 503 → 皆在寫入前中止、零寫入。
- 🔴 **升級殘留（QF-20 停損後、r7 剩餘理論邊角 + live 門檻，誠實列、未做）**：
  1. 來源若為 accessor/Proxy（非 plain JSON data）：`Object.assign` 會執行來源 own getter 一次——目前假設上游讀取器交付 plain data object；正式接線前由上游讀取器保證（或加 accessor/Proxy 拒收）。
  2. **更正（Codex r2）：scan 實際會用到的必要＋optional 欄位已在權威邊界 reconcileToStore 驗證**——license{holderRef,
     licenseType,expiresAt}、incident{subjectRef,category,occurredAt,legalDeadlineAt}＋提供則驗的 reportedAt(有限數字)/
     obligationVersion(非空字串)，壞值在任何 store 動作前拒收。故**本模組不再把這些欄位 schema 丟給上游**。殘留＝「scan
     不使用的其他 FHIR 資源完整 schema」（如 Practitioner/Incident 的其餘欄位）＝上游完整 reader 責任，不影響本模組判斷。
  3. **live 啟用硬門檻（切換窗口/跨 lane）**：runtime/index.ts 已於 packet-r-flagsink 接通 **RedisFlagStore 持久對帳（single-process）**，但 ① reader 仍為 `inMemoryTenantReader`（demo registry），正式須換「租戶 registry + FHIR 分頁讀取器」（讀盡才建 AuthoritativeTenantInput）；② sink 為 RedisFlagStore 非 FhirFlagSink，若最終 flag 要寫回 FHIR `Flag`/`Communication` 則另接；③ 跨 process 同租戶序列化（分散式鎖）＝部署殘留。故 FhirFlagSink→FHIR 寫回這條整合仍為 **artifact，未達 integrated/released**（RedisFlagStore 這條 single-process 已接通並測）。
- 定性：**P0 結構性硬化已足**（null-prototype + 自有欄位 + 錨定權威 + 逐筆重驗 + 凍結外殼＝prototype 污染整類正解）；剩餘為上游/部署責任，QF-20 第 7 輪停損，不再進 r8。

## 單一寫入者 / 收尾
- writer：Lane-R（本任務）。targets：僅 `reliability/`。
- 異質審查：Gate7/8＝Codex R1→R4、**R4 通過**；Gate9＝Codex 複審 4 輪後**模組範圍技術驗收通過（ACCEPT，限縮範圍；零 Critical 零現行 Major）**，與上方第 12 行一致（不含跨 process 重啟去重／FHIR Flag 持久寫回＝🔴 殘留）。收據與 Codex 全文在本 session scratchpad（repo 外）：`codex-*-out.txt`。
- 根目錄 `README.md`/`SPEC-BASELINE.md`/`docs/*` 若仍述「runtime 驅動 OutboxProcessor」為跨 lane 文件殘影，待控制中樞對齊（本模組已於 processor.ts/store.ts/本檔修正）。
