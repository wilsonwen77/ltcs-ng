# OCR Redis no-PHI 交付收據（2026-11-01）

## 結果

- 使用獨立 Redis/AOF（`127.0.0.1:16389`，`appendonly=1`）做可逆隔離驗證。
- `redis-no-phi.integration.test.ts`：**1 passed／0 failed／0 skipped**。
- queue payload 不含原圖 marker、URI、`rawText`；worker returnvalue 僅保留 opaque `textHandle` 與摘要欄位。
- AOF 重啟讀回驗證通過；隔離 container／volume 已移除，未碰正式 Redis 或 Gemini 金鑰。

## 殘留

正式金鑰輪替、volume 權限、正式部署與成本上限仍待 Wilson／正式環境裁決；此收據不代表正式上線。
