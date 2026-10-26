# infra — LTCS-NG FHIR 核心基礎設施

長照次世代平台 P0 PoC 的基礎設施層：**HAPI FHIR JPA + PostgreSQL + Redis**，以 Docker Compose 一鍵起停。
單一寫入者（QF-05）：本目錄由子代理1（DevOps）維護，不碰 backend/frontend/reliability/packages。

## 元件與連線資訊
| 服務 | 容器 | 映像 | 容器內埠 | 主機對外埠 | 說明 |
|---|---|---|---|---|---|
| FHIR server | ltcsng-hapi | hapiproject/hapi:v7.4.0 | 8080 | **8081** | FHIR R4 canonical store |
| 資料庫 | ltcsng-pg | postgres:16 | 5432 | 不對外 | HAPI 走內網 `postgres:5432` |
| 快取/佇列 | ltcsng-redis | redis:7 | 6379 | **16379** | 供 reliability(BullMQ) 用 |

> ⚠️ **對外埠非預設值**，因本機埠衝突調整（詳見 VERIFY.md「遇到的坑」）：
> - HAPI 用 **8081**（8080 被 Wilson 正式服務 member-local 佔用）
> - Redis 用 **16379**（6379 被原生 Windows Redis 佔用）
> - Postgres **不對外**（5432 被原生 Windows PostgreSQL 佔用；HAPI 不需主機埠）

### 重要端點
- FHIR Base URL：`http://localhost:8081/fhir`
- CapabilityStatement：`http://localhost:8081/fhir/metadata`
- **HAPI Web UI（測試器）**：`http://localhost:8081/`
- DB 連線（容器內）：`jdbc:postgresql://postgres:5432/hapi`，帳密 `hapi/hapi`
- Redis（主機）：`localhost:16379`

## 啟動 / 停止 / 重置
```bash
cd D:/life/ltcs-ng/infra

# 啟動（背景）— 首次會拉 image，可能數分鐘
docker compose up -d

# 看狀態 / 日誌
docker ps --filter name=ltcsng
docker logs -f ltcsng-hapi

# 驗證 FHIR 就緒（應回 200 + CapabilityStatement）
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8081/fhir/metadata

# 停止（保留資料）
docker compose stop

# 停止並移除容器（保留 pgdata volume）
docker compose down

# 完全重置（⚠️ 刪 DB 資料）
docker compose down -v
```
> ⚠️ 本機同時運行 Wilson 其他正式容器。`docker compose stop/down` 只影響本 compose（ltcsng-*），
> 但機器上的 LIVE 服務保護閘可能攔截 down/stop；如需執行請依閘提示處理，**切勿停他人容器**。

## HAPI 就緒時間
容器 up 後 HAPI 需約 30–60 秒完成 Spring Boot + JPA schema 初始化，`/metadata` 才回 200。
用上方 curl 輪詢直到 200 再接後續元件。

## conformance 基線與 IG
- 版本鎖定：`ig-packages.lock.json`（R4.0.1 + TW Core 1.0.0 + tw.iii.ltc 1.1.0 + SDC 3.0.0 + Extensions）。
- 載入步驟：`load-ig.md`。
- 實測驗證：`VERIFY.md`。

## 檔案
```
infra/
├─ docker-compose.yml           # Postgres16 + HAPI v7.4.0 + Redis7
├─ docker-compose.yml.bak.20261022  # 改埠前備份
├─ ig-packages.lock.json        # conformance 基線版本鎖定
├─ load-ig.md                   # IG 套件載入指南
├─ VERIFY.md                    # 實測驗證結果
└─ README.md                    # 本檔
```
