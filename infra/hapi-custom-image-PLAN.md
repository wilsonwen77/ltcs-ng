# 自建 HAPI Image 規劃（Gate 5/6 支援）— 等 Wilson 裁示「image：是／否」

> 狀態：**規劃中（PLANNING ONLY）**，尚未 build、尚未改 compose。
> 作者：Lane-I（infra/FHIR 核心）｜建立：2026-10-23 台北
> 用途：Gate 5（SMART 非對稱 + JWKS）、Gate 6（真 Bulk Data）需要在 HAPI 伺服器內
> 掛 `AuthorizationInterceptor` / SMART 能力，官方 `hapiproject/hapi` 預設映像無法以純
> 環境變數達成逐物件授權攔截 → 須自建映像。**此為 L 級變更（動 image/安全邊界），
> 需 Wilson 紅線裁示後才可進入施工。**

---

## 1. 為什麼需要自建 image（結論先行）

- 現用 `hapiproject/hapi:v7.4.0`（hapi-fhir-jpaserver-starter 打包）可用 `application.yaml`/
  環境變數開關「內建」功能（partitioning、validation 等），**但自訂 Java 攔截器
  （`AuthorizationInterceptor`、SMART capability、Bulk group export 授權）無法只靠環境變數注入**。【推論：依 HAPI starter 架構，自訂 `@Interceptor` Bean 須進 classpath】
- Gate 5/6 要「伺服器端逐物件授權 + SMART 非對稱 JWT 驗簽 + Bulk Data 授權」，這些是
  server interceptor 層的程式，必須編譯進映像。

## 2. 兩種實作路線（含取捨）

### 路線 A：FROM 官方映像 + 疊自訂 jar（輕量、推薦優先評估）
```dockerfile
# 多階段：builder 編譯自訂攔截器 jar
FROM maven:3.9-eclipse-temurin-17 AS builder
WORKDIR /build
COPY interceptors/pom.xml .
RUN mvn -q -o dependency:go-offline || mvn -q dependency:go-offline
COPY interceptors/src ./src
RUN mvn -q -DskipTests package

# runtime：疊在官方 starter 映像上
FROM hapiproject/hapi:v7.4.0
# 將自訂攔截器 jar 放入 starter 的 extra-classpath（實際路徑待驗證）
COPY --from=builder /build/target/ltcsng-interceptors-*.jar /app/extra-classes/
# application.yaml 註冊攔截器 Bean（實際機制待驗證）
COPY config/application.yaml /app/config/application.yaml
```
- 優點：沿用官方映像的 Spring Boot 組態、JPA、partitioning，升級面小。
- 風險 / 待驗證（🔴 build 前必證）：
  1. 官方 starter 映像**是否支援 extra-classpath / 外掛 Bean 掃描**、確切路徑與屬性名。【推論，須查 hapi-fhir-jpaserver-starter v7.4.0 官方文件與映像結構】
  2. 自訂 Bean 的 `@Configuration` 是否被 Spring component-scan 掃到（package 命名）。
  3. 攔截器與既有 partitioning interceptor 的執行順序。

### 路線 B：Fork starter 原始碼 + Maven 全建（重、相容性最穩但工程量大）
- clone `hapifhir/hapi-fhir-jpaserver-starter` 對應 v7.4.0 tag，加 `@Bean AuthorizationInterceptor`，`mvn package` 產自家映像。
- 優點：Bean 註冊機制與官方一致、文件最完整。
- 缺點：需維護 fork、Maven 相依樹大（build 時間長、image 體積大）、未來升版要 rebase。

## 3. Java/Maven 進 Docker 的風險（Wilson 關注點）
| 風險 | 說明 | 緩解 |
|---|---|---|
| build 時間/體積 | Maven 拉相依樹數分鐘～十分鐘、image 可能 +數百 MB | 多階段 build（builder 不進 runtime）、本機 maven cache volume |
| 相依版本漂移 | 攔截器相依的 hapi-fhir 版本須**精確對齊** v7.4.0 | pom 鎖 `hapi-fhir.version=7.4.0`、lock 檔記 sha256 |
| 供應鏈 | Maven Central 拉套件引入外部信任 | 固定版本、記錄 integrity、離線 build 評估 |
| 與 backend 整合測試衝突 | 換 image 需重啟 HAPI → 影響 backend lane（共用 8081） | **重啟前必 SendMessage 控制中樞協調**（見 §5） |
| 授權邏輯正確性 | 攔截器是安全程式，自寫易留繞過（見 Codex R3 教訓） | L 級須非作者（Codex）複審 + 故意違規被擋實證 |

## 4. 建議的驗收閘（真正 build 後）
- Gate 5：未帶合法 SMART JWT → 403；帶他租戶/過期/錯簽 JWT → 403；JWKS 輪替可驗。
- Gate 6：`$export` 群組匯出只回本租戶資源、他租戶 0 命中；無授權 → 403。
- 每個斷言都要「故意違規被擋」實證（命令 + 非零/403 + 穩定錯誤碼）。

## 5. 施工前紅線 / 協調（務必遵守）
1. **Wilson 未裁示「image：是」前，本文件只做規劃，不 build、不改 compose、不換 image。**
2. 任何換 image / 重啟 HAPI **前**，先 SendMessage 控制中樞，確認 backend lane 整合測試
   不在跑、約定協調窗口（共用 HAPI 8081）。
3. L 級變更完成後交 Codex 非作者複審，附故意違規被擋實證，才可宣稱完成。

## 6. 待 Wilson 決策項
- **image：是／否？**（是 → 進一步選路線 A 或 B；否 → Gate 5/6 另尋方案或延後）
- 若「是」，優先 build 路線 A（輕量）並先完成 §2-A 的三項「build 前必證」。
