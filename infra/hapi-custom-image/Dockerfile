# 自建 HAPI image（路線 A：疊自訂 AuthorizationInterceptor jar 到官方映像）
# - Maven/JDK 全在 builder 容器內編譯，不裝 Wilson 主機。
# - runtime 疊在官方 hapiproject/hapi:v7.4.0；官方 Entrypoint 的 -Dloader.path 已含
#   /app/extra-classes，故 jar 放此即上 classpath（實測 image config 確認）。
# - 可逆：刪此 image 即還原用官方映像。

# ---------- Stage 1：容器內 Maven 編譯攔截器 jar ----------
# Codex minor#5：builder 也鎖 digest（避免浮動）。
FROM maven:3.9-eclipse-temurin-17@sha256:1a352420f7aba21f5ad08df31bab55f74c013fb491f1ae8ab1dd7ff9ed698584 AS builder
WORKDIR /build
COPY interceptors/pom.xml .
# 先解析相依以利 layer 快取（失敗不中斷，交由 package 階段報錯）
RUN mvn -q -B dependency:go-offline || true
COPY interceptors/src ./src
# Codex minor#5：build 要跑測試（含故意違規矩陣+真 rule 判斷），測試紅則 build 失敗。
RUN mvn -q -B package

# ---------- Stage 2：疊在官方映像（distroless, java17, USER 65532） ----------
# 固定 base digest（Codex minor#2：避免 tag 浮動）；digest 來源 infra/VERIFY.md 實測。
FROM hapiproject/hapi:v7.4.0@sha256:f34b41f5002665f384cf344da2d8e653025bd095aa37aa6f5a9d6dc0dac75684
# 將編好的 jar 放入 classpath 目錄；0644 世界可讀，distroless 非 root 可讀取。
COPY --from=builder /build/target/ltcsng-interceptors-0.1.0.jar /app/extra-classes/ltcsng-interceptors-0.1.0.jar
# 注意：本 image 只「含」攔截器 jar，未自動啟用。
# 啟用＝切換時於 docker-compose 的 hapi-fhir 服務加環境變數：
#   hapi.fhir.custom-interceptor-classes: com.ltcsng.fhir.LtcsngAuthorizationInterceptor
# （符合控制中樞「建好但先不切換」；啟用與換 image 於協調窗口一起做。）
