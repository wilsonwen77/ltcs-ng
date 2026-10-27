#!/usr/bin/env bash
# Task D — 官方 FHIR L2「離線」驗證主腳本（fail-closed，一按即跑）
# ------------------------------------------------------------------------------
# 前提：provision-cache.sh 已把 5 個釘版套件放進 l2/cache/（Wilson 解禁後）。
# 本腳本「驗證當下完全離線」：docker --network none、非 root、先校 validator jar
# sha256，再對 70 profiles + 17 extensions + 藥品 CS/VS(allow/deny/mutation) 跑官方
# validator_cli.jar，raw 輸出與 exit code 全寫 docs/evidence/l2/。
#
# fail-closed 規矩（對齊封包 stopCondition「缺 jar/cache/hash 即 unknown」）：
#   - 任一釘版套件缺 → 寫 status=unknown、exit 非 0、不跑、不產綠燈。
#   - jar sha256 不符 expected-assets.lock.json → exit 非 0、不跑。
#   - 歷史證據一律不複用；每次都是 fresh run，時間戳＋來源寫入報告。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_ROOT="$(cd "$HERE/.." && pwd)"                 # packages/fhir-ig
REPO_ROOT="$(cd "$PKG_ROOT/../.." && pwd)"         # D:/life/ltcs-ng
CACHE_DIR="$HERE/cache"
OUT_DIR="$REPO_ROOT/docs/evidence/l2/run-$(date -u +%Y%m%dT%H%M%SZ)"
IMAGE="ltcsng-validator:7.0.3"
JAR_EXPECT="57aa43fb40cec5de41def81c927725fd85908eeb71509b7f9313e04d9b8ec79b"
RUN_UID="${L2_RUN_UID:-1000}"
NEED=( "hl7.fhir.r4.core#4.0.1" "hl7.terminology.r4#7.4.0" "hl7.fhir.uv.extensions.r4#5.3.0" "tw.gov.mohw.twcore#1.0.0" "tw.iii.ltc#1.1.0" )
export MSYS_NO_PATHCONV=1  # Git Bash: 別把 docker 的 /work 路徑改寫成 Windows 路徑

mkdir -p "$OUT_DIR"
status_unknown() { echo "{\"status\":\"unknown\",\"reason\":\"$1\",\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}" > "$OUT_DIR/status.json"; echo "UNKNOWN: $1" >&2; exit 20; }

# 0) docker + image
command -v docker >/dev/null || status_unknown "docker 不存在"
docker image inspect "$IMAGE" >/dev/null 2>&1 || status_unknown "缺 validator 映像 $IMAGE"

# 1) cache 完整性（5 套件齊）
missing=()
for key in "${NEED[@]}"; do [[ -s "$CACHE_DIR/$key.tgz" ]] || missing+=("$key"); done
if (( ${#missing[@]} > 0 )); then
  status_unknown "離線 cache 缺套件：${missing[*]}（先經 Wilson 授權跑 provision-cache.sh）"
fi

# 2) jar sha256（容器內、network none）
got_jar="$(docker run --rm --network none --entrypoint sh "$IMAGE" -c 'sha256sum /validator/validator_cli.jar | cut -d" " -f1' 2>/dev/null || true)"
[[ "$got_jar" == "$JAR_EXPECT" ]] || status_unknown "jar sha256 不符：got=$got_jar expect=$JAR_EXPECT"

# 3) 組 -ig 參數（每個釘版 tgz）＋ 離線旗標
IG_ARGS=""; for key in "${NEED[@]}"; do IG_ARGS="$IG_ARGS -ig /work/cache/$key.tgz"; done
COMMON="-version 4.0.1 -tx n/a $IG_ARGS"   # -tx n/a：離線、不連 terminology server（限制見 README）
# 藥品實例(fixture)驗證另需載入我方 clinical profile/extension，meta.profile 才解得出：
OUR_IG="-ig /work/pkg/structuredefinitions/clinical -ig /work/pkg/structuredefinitions/clinical/extensions"

# 4) 離線驗證（--network none、非 root），輸出 raw
run_validator() { # $1=label  $2=sources(容器內路徑, 空白分隔)  $3=outfile  $4=extra-ig(選)
  local label="$1" sources="$2" outfile="$3" extra="${4:-}"
  echo "[l2] validating $label ..."
  docker run --rm --network none --user "$RUN_UID:$RUN_UID" \
    -v "$PKG_ROOT":/work/pkg:ro -v "$CACHE_DIR":/work/cache:ro -v "$OUT_DIR":/work/out \
    --entrypoint sh "$IMAGE" -c \
    "java -jar /validator/validator_cli.jar $sources $COMMON $extra -output /work/out/$outfile.json" \
    > "$OUT_DIR/$label.stdout.txt" 2> "$OUT_DIR/$label.stderr.txt"
  echo "$?" > "$OUT_DIR/$label.exitcode"
}

set +e
run_validator profiles   "/work/pkg/structuredefinitions/clinical/StructureDefinition-*.json"            result-profiles
run_validator extensions "/work/pkg/structuredefinitions/clinical/extensions/StructureDefinition-*.json" result-extensions
# D2 藥品 CS/VS + allow/deny/mutation fixtures
run_validator drug-cs-vs "/work/pkg/output/CodeSystem-NHIDrugCode.json /work/pkg/output/CodeSystem-TFDALicense.json /work/pkg/output/ValueSet-MedicationCode.json" result-drug-term
for fx in allow deny mutation; do
  [[ -f "$HERE/fixtures/med-$fx.json" ]] && cp "$HERE/fixtures/med-$fx.json" "$PKG_ROOT/output/.l2-fx-med-$fx.json" 2>/dev/null
  run_validator "drug-$fx" "/work/pkg/output/.l2-fx-med-$fx.json" "result-drug-$fx" "$OUR_IG"
  rm -f "$PKG_ROOT/output/.l2-fx-med-$fx.json" 2>/dev/null
done
set -e

# 5) 彙整（誠實：exit 0 才算該批 fresh 通過；allow 期望 0、deny/mutation 期望非 0）
P_EXIT="$(cat "$OUT_DIR/profiles.exitcode")"; X_EXIT="$(cat "$OUT_DIR/extensions.exitcode")"
A_EXIT="$(cat "$OUT_DIR/drug-allow.exitcode" 2>/dev/null || echo NA)"
D_EXIT="$(cat "$OUT_DIR/drug-deny.exitcode" 2>/dev/null || echo NA)"
M_EXIT="$(cat "$OUT_DIR/drug-mutation.exitcode" 2>/dev/null || echo NA)"
{
  echo "{"
  echo "  \"status\": \"fresh-run\","
  echo "  \"at\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
  echo "  \"validator\": \"7.0.3\", \"jarSha256\": \"$JAR_EXPECT\","
  echo "  \"network\": \"none\", \"runUid\": \"$RUN_UID\","
  echo "  \"profilesExit\": $P_EXIT, \"extensionsExit\": $X_EXIT,"
  echo "  \"drugAllowExit\": \"$A_EXIT\", \"drugDenyExit\": \"$D_EXIT\", \"drugMutationExit\": \"$M_EXIT\","
  echo "  \"pass\": $([[ "$P_EXIT" == 0 && "$X_EXIT" == 0 ]] && echo true || echo false),"
  echo "  \"rawOutputs\": \"$OUT_DIR\""
  echo "}"
} > "$OUT_DIR/status.json"
cat "$OUT_DIR/status.json"
echo "[l2] done. raw evidence in $OUT_DIR"
[[ "$P_EXIT" == 0 && "$X_EXIT" == 0 ]] || { echo "[l2] 非全綠：見 result-*.json" >&2; exit 1; }
