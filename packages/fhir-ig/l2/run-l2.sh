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

# 3) 離線 package cache：validator 以 -version 載 R4 core 時會去 package server 抓，
#    故須把 5 套件解壓成 ~/.fhir/packages 佈局掛入（容器 HOME=/home/ubuntu），核心即從 cache 載、不連網。
PKGCACHE="$HERE/pkgcache"
[[ -d "$PKGCACHE/hl7.fhir.r4.core#4.0.1/package" ]] || status_unknown "pkgcache 未建（先跑 provision-cache.sh 或解壓 cache/*.tgz 到 pkgcache/<id>/package）"
# -ig：core 由 -version 自 cache 載，其餘 4 套件以 tgz 掛為 IG（依賴亦自 cache 解析）
IG_ARGS=""; for key in "${NEED[@]}"; do [[ "$key" == hl7.fhir.r4.core#* ]] && continue; IG_ARGS="$IG_ARGS -ig /work/cache/$key.tgz"; done
# 我方完整 IG context：含 vendor-custom-flag(structuredefinitions/ 根)、Basic 欄位 ext、clinical profile/ext、output 的 CS/VS，
# 否則 SD 上掛的 meta-extension(vendor-custom-flag) 與我方碼表解不出 → 誤報 error。驗證目標同時在 -ig 中，validator 依 canonical 去重。
OUR_IG="-ig /work/pkg/structuredefinitions -ig /work/pkg/structuredefinitions/extensions -ig /work/pkg/structuredefinitions/clinical -ig /work/pkg/structuredefinitions/clinical/extensions -ig /work/pkg/output"
COMMON="-version 4.0.1 -tx n/a $IG_ARGS $OUR_IG"   # -tx n/a：離線、不連 terminology server（限制見 README）
CACHE_MOUNT="-v $PKGCACHE:/home/ubuntu/.fhir/packages"

# 4) 離線驗證（--network none、非 root），輸出 raw
run_validator() { # $1=label  $2=sources(容器內路徑, 空白分隔)  $3=outfile  $4=extra-ig(選)
  local label="$1" sources="$2" outfile="$3" extra="${4:-}"
  echo "[l2] validating $label ..."
  docker run --rm --network none --user "$RUN_UID:$RUN_UID" \
    -v "$PKG_ROOT":/work/pkg:ro -v "$CACHE_DIR":/work/cache:ro -v "$OUT_DIR":/work/out $CACHE_MOUNT \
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
  run_validator "drug-$fx" "/work/pkg/output/.l2-fx-med-$fx.json" "result-drug-$fx"
  rm -f "$PKG_ROOT/output/.l2-fx-med-$fx.json" 2>/dev/null
done
set -e

# 5) 彙整（誠實：**解析 result JSON 的 error 數**，不信多檔批次的 process exit code——
#    官方 validator 多檔批次即使有內容 error 仍可能 exit 0，只看 exit 會假綠。）
#    判定：profiles/extensions/drug-term/drug-allow 期望 errors=0；drug-deny/drug-mutation 期望 errors>0（故意違規被擋）。
node -e '
const fs=require("fs"),dir=process.argv[1];
function errs(f){const fp=dir+"/"+f;if(!fs.existsSync(fp))return null;const j=JSON.parse(fs.readFileSync(fp,"utf8"));
  const cnt=iss=>(iss||[]).filter(i=>["error","fatal"].includes((i.severity||"").toLowerCase())).length;
  if(j.resourceType==="Bundle"){let e=0,n=0;for(const en of j.entry||[]){const o=en.resource;if(o&&o.resourceType==="OperationOutcome"){n++;e+=cnt(o.issue);}}return{files:n,errors:e};}
  if(j.resourceType==="OperationOutcome")return{files:1,errors:cnt(j.issue)};return{files:0,errors:0};}
const P=errs("result-profiles.json"),X=errs("result-extensions.json"),T=errs("result-drug-term.json"),
      A=errs("result-drug-allow.json"),D=errs("result-drug-deny.json"),M=errs("result-drug-mutation.json");
const pass = P&&X&&A&&D&&M && P.errors===0 && X.errors===0 && (T?T.errors===0:true) && A.errors===0 && D.errors>0 && M.errors>0;
const out={status:"fresh-run",at:new Date().toISOString(),validator:"7.0.3",jarSha256:process.argv[2],
  network:"none",runUid:process.argv[3],verdictBasis:"parsed result JSON error counts (NOT process exit code)",
  profiles:P,extensions:X,drugTerm:T,drugAllow:A,drugDeny:D,drugMutation:M,
  pass:!!pass, rawOutputs:dir};
fs.writeFileSync(dir+"/status.json",JSON.stringify(out,null,2));
console.log("[l2] parsed verdict: pass="+pass+" profiles.errors="+(P&&P.errors)+" extensions.errors="+(X&&X.errors)+" deny.errors="+(D&&D.errors)+" mutation.errors="+(M&&M.errors));
process.exit(pass?0:1);
' "$OUT_DIR" "$JAR_EXPECT" "$RUN_UID"
L2_PASS=$?
cat "$OUT_DIR/status.json"
echo "[l2] done. raw evidence in $OUT_DIR"
[[ "$L2_PASS" == 0 ]] || { echo "[l2] 非全綠或故意違規未被擋：見 result-*.json / status.json" >&2; exit 1; }
