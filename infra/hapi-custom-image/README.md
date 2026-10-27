# 自建 HAPI image（含 LtcsngAuthorizationInterceptor）

Wilson 2026-10-23 裁示 image=是；路線 A（疊 jar）。Maven/JDK 全在容器內、不裝主機、可逆。

## 檔案
```
infra/hapi-custom-image/
├─ Dockerfile                                   # 多階段：Maven 編譯 → 疊官方 v7.4.0
├─ interceptors/
│  ├─ pom.xml                                   # hapi-fhir 7.4.0 provided
│  └─ src/main/java/com/ltcsng/fhir/
│     └─ LtcsngAuthorizationInterceptor.java    # fail-closed 基線 + Gate5 掛載點
└─ README.md
```

## 建置（不影響運行中 HAPI；不切換）
```bash
cd D:/life/ltcs-ng/infra/hapi-custom-image
docker build -t ltcsng-hapi-auth:v7.4.0-0.1.1 .
```
- 產出本機 image `ltcsng-hapi-auth:v7.4.0-0.1.1`，**不覆蓋**官方 `hapiproject/hapi:v7.4.0`。`0.1.1` 新增最小化的 CodeSystem `$validate-code` 唯讀操作授權。
- 運行中的 `ltcsng-hapi` 容器不受影響（仍用官方映像，直到協調窗口才切換）。
- 可逆：`docker rmi ltcsng-hapi-auth:v7.4.0-0.1.1` 即還原。

## 攔截器現況（⚠️ 切換前必讀）
- 目前為 **fail-closed 基線**：放行 `/metadata`，**FHIR REST 資料操作**（Patient/Observation 等的 read/search/write/$op）一律拒絕（含匿名與任何 Bearer）。
  - 註（Codex 實測）：Spring Boot 的 `/`、`/actuator/health` 等非 FHIR 端點仍回 200（AuthorizationInterceptor 只管 FHIR REST 面），不在此攔截器職責內；正式邊界由埠關閉/反代承擔。
- **尚未**實作 SMART JWT 驗簽 / scope / 租戶逐物件授權＝Gate 5 待辦（見 GATE5-SMART-AUTH-DESIGN.md，骨架已進 interceptors/）。
- 在 Gate 5 實作完成並經非作者（Codex）複審前，**不得**作為正式授權邊界切換上線
  （否則 backend 正常請求也會被拒；這是刻意的安全失敗設計）。

## 切換（Gate1 真關閉＋Gate5）＝協調窗口三件一起做
等 Lane-B 整合測試暫停點 + 控制中樞協調，於 `infra/docker-compose.yml` 的 hapi-fhir 服務：
1. `image:` 改為 `ltcsng-hapi-auth:v7.4.0-0.1.1`
2. 加環境變數啟用攔截器：
   ```yaml
   hapi.fhir.custom-interceptor-classes: com.ltcsng.fhir.LtcsngAuthorizationInterceptor
   ```
3. 移除 `127.0.0.1:8081:8080` host port（backend 改走內網 hapi-fhir:8080）
→ 達成 Gate 1 真正關閉 + Gate 5 SMART 邊界。切換前後都要過 Codex 複審與故意違規被擋實證。

## Gate 6（真 Bulk Data）
同一 image 上，於攔截器/組態擴充 `$export` 群組匯出授權，後續任務處理。
