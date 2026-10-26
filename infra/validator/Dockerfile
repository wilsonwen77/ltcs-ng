# 官方 HL7 FHIR Validator（Level-2）獨立容器。build context 須為 infra/。
# 可重現＋離線：釘版下載+sha256 驗證(validator jar)、baked IG 並驗 sha256、baked 完整 package closure cache。
# runtime 以 --network none -tx n/a 離線跑（見 validate.sh）；不碰運行中 HAPI、無主機埠、非 root。
# 【Codex 退修 retouch】Major-1 離線 closure、Major-2 隔離/非 root、IG sha 驗證(Minor)。

# ── 取得並驗證 validator_cli.jar（fail-closed：hash 不符 build 失敗）──
FROM curlimages/curl:8.11.1 AS fetch
ARG VALIDATOR_VERSION=7.0.3
ARG VALIDATOR_SHA256=57aa43fb40cec5de41def81c927725fd85908eeb71509b7f9313e04d9b8ec79b
WORKDIR /tmp
RUN curl -fsSL -o validator_cli.jar \
      "https://github.com/hapifhir/org.hl7.fhir.core/releases/download/${VALIDATOR_VERSION}/validator_cli.jar" \
 && echo "${VALIDATOR_SHA256}  validator_cli.jar" | sha256sum -c -

# ── runtime：JRE + jar + baked IG(驗 sha) + baked package closure + 非 root ──
FROM eclipse-temurin:17-jre
ARG IG_SHA256=6c6598da7610412821a5f3e9608322865d62d0a3b5e41571483aad021049b842
LABEL org.ltcsng.component="hl7-fhir-validator" \
      org.ltcsng.validator-version="7.0.3"
# 非 root 執行者（Codex Major-2）
RUN groupadd -r val && useradd -r -g val -m -d /home/val val
WORKDIR /validator
COPY --from=fetch /tmp/validator_cli.jar /validator/validator_cli.jar
# baked 鎖定 IG + 完整性驗證（Codex Minor：Dockerfile 驗 IG sha，fail-closed）
COPY ig-packages/tw.iii.ltc.tgz /validator/igs/tw.iii.ltc.tgz
RUN echo "${IG_SHA256}  /validator/igs/tw.iii.ltc.tgz" | sha256sum -c -
# baked 完整 package closure（Codex Major-1：離線可重現，runtime --network none 不再下載）。
# 以單一 tgz COPY 後容器內解壓（避免數萬小檔 COPY 在 Windows buildkit 觸發 I/O error）。
# 內容＝validator 解析之真實 closure（排除 hl7.fhir.r4.examples，符 ig-packages.lock 政策）。
COPY validator/fhircache.tgz /tmp/fhircache.tgz
RUN mkdir -p /home/val/.fhir/packages \
 && tar -xzf /tmp/fhircache.tgz -C /home/val/.fhir/packages \
 && rm /tmp/fhircache.tgz
RUN chown -R val:val /home/val/.fhir /validator
USER val
ENV HOME=/home/val
ENTRYPOINT ["java","-jar","/validator/validator_cli.jar"]
CMD ["-help"]
