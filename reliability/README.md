# @ltcs-ng/reliability — 可靠性骨幹

P0 PoC 的可靠性骨幹（Codex C-02 + 必補#3）。回應「FHIR Subscription 不能單獨承擔
期限/生命安全告警」：以 **durable scheduler**（定時掃描，不靠 Subscription）+
**outbox（BullMQ job 為 durable store）+ retry/DLQ + 下游去重** 補強。

送達語意（誠實）：本模組提供「AT-LEAST-ONCE 送達 + 下游去重建構塊」。**真正的
exactly-once（連下游實體動作都只一次）仍需接上真下游並由其以 idempotencyKey 原子去重**；
且「worker 當機不丟」已實證，「Redis 當機/斷電不丟」需 infra 開 AOF/備援。詳見 `VERIFY.md`。

## 兩大能力
1. **Durable scheduler**（`src/domain/scheduler/`）— 定時掃描當前狀態、補回 Subscription 漏掉的告警、逾期升級。內含兩個 timer job：
   - 證照到期掃描（`licenseExpiryScan`）
   - 意外通報法定期限倒數（`incidentDeadlineScan`）
2. **Outbox + retry/DLQ**（`src/domain/outbox/`）— 申報送件狀態機：`pending → sending → confirmed / failed → retry → dead(DLQ)`，含 idempotency key、逾時重送、重複防止。

領域邏輯與傳輸分離：純領域（可用 FakeClock 決定性測試）＋ `src/runtime/bullmq/`（BullMQ + Redis 真執行層）。

## 指令
```bash
npm i
npm test          # vitest（核心邏輯免外部服務；BullMQ 整合測試在 Redis 不可達/版本<5 時自動 skip）
npm run typecheck # tsc --noEmit
npm start         # 以 BullMQ+Redis 跑 PoC 執行層（需 Redis>=5 且已開 AOF）
# 預設連 docker 的 127.0.0.1:16379（compose ltcsng-redis）；其他環境以 REDIS_URL 覆寫。
# 注意：host 原生 6379 是 redis-server.exe v3.0.504（無 AOF、BullMQ 不支援），勿連。
```

驗證結果見 `VERIFY.md`。
