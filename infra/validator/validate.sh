#!/usr/bin/env bash
# 官方 HL7 FHIR Validator — 輕量版（Wilson 2026-10-24 核准）：
#   不建自訂 image、不 build-time COPY 巨量小檔（676MB bake 兩度壓垮 Docker 儲存）。
#   改 runtime 掛載 validator_cli.jar + IG 進 stock eclipse-temurin:17-jre。
# 用法：bash validate.sh <resource.json> [額外 validator 參數，如 -profile <canonical>]
# 資產位置（env）：LTCSNG_VALIDATOR_JAR（validator_cli.jar 路徑，釘 7.0.3+sha256，見 validator.lock.json）；
#   LTCSNG_VALIDATOR_IG（預設 ../ig-packages/tw.iii.ltc.tgz）。
# 隔離：--rm 即棄、輸入唯讀掛載、--cap-drop ALL、不寫宿主/業務資料；validator 的 package cache 寫在
#   容器內 ephemeral FS（--rm 清除）。離線化（baked 完整 cache）＝CI 另解，見 lock offlineOption。
# 退出碼：0＝驗證完成且無 error；非 0＝驗證錯誤或初始化/網路/套件/I-O 失敗（須看輸出 issue）。
set -euo pipefail
JRE="${LTCSNG_VALIDATOR_JRE:-eclipse-temurin:17-jre}"
JAR="${LTCSNG_VALIDATOR_JAR:?設 LTCSNG_VALIDATOR_JAR＝validator_cli.jar 路徑}"
IG="${LTCSNG_VALIDATOR_IG:-$(dirname "$0")/../ig-packages/tw.iii.ltc.tgz}"
SRC="${1:?用法: validate.sh <resource.json> [額外參數]}"; shift || true
# Windows/Git Bash：cygpath -a -m 轉 Docker Desktop 認得的絕對混合形式(D:/...)；非 Windows 退回 readlink。
abs() { cygpath -a -m "$1" 2>/dev/null || readlink -f "$1"; }
JARA="$(abs "$JAR")"; IGA="$(abs "$IG")"; SRCA="$(abs "$SRC")"
MSYS_NO_PATHCONV=1 docker run --rm --cap-drop ALL \
  -v "${JARA}:/v/validator_cli.jar:ro" \
  -v "${IGA}:/v/igs/tw.iii.ltc.tgz:ro" \
  -v "${SRCA}:/data/input.json:ro" \
  "$JRE" \
  java -jar /v/validator_cli.jar -version 4.0.1 -ig /v/igs/tw.iii.ltc.tgz "$@" /data/input.json
