#!/usr/bin/env bash
# Task D — validator 引擎 bootstrap 相依「有界自動解」腳本（控制中樞 2026-10-27 准方案 A 有界）
# ------------------------------------------------------------------------------
# 迴圈：離線探測 validator 初始化 → 抓它要求卻缺的套件 → 驗證「HL7 官方標準」才下載
# （來源限 packages.fhir.org）→ 記 sha256 → 解壓進 pkgcache → 重試。上限 MAXIT 輪。
# 界限（控制中樞）：
#   - 只下載 hl7.fhir.* / hl7.terminology.*（含 hl7.fhir.xver-extensions）＋ tw.gov.mohw.twcore / tw.iii.ltc。
#   - 遇「非 HL7 官方／非上述前綴／來源非 packages.fhir.org」→ STOP、exit 30、回控制中樞（可能要 Wilson）。
#   - 不碰 secret、不動正式。
# 需 L2_PROVISION_AUTHORIZED=1（下載權限閘）。
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_ROOT="$(cd "$HERE/.." && pwd)"
CACHE_DIR="$HERE/cache"; PKGCACHE="$HERE/pkgcache"; DEPLOG="$HERE/engine-deps.resolved.json"
IMAGE="ltcsng-validator:7.0.3"; RUN_UID="${L2_RUN_UID:-1000}"; MAXIT=8
# 注意：MSYS_NO_PATHCONV 僅能用於 docker -v 路徑；全域 export 會壞掉 curl -o 寫檔(error 23)，故只在 docker 行內設。

[[ "${L2_PROVISION_AUTHORIZED:-0}" == "1" ]] || { echo "REFUSED: 需 L2_PROVISION_AUTHORIZED=1（下載權限閘）" >&2; exit 10; }
command -v curl >/dev/null || { echo "need curl" >&2; exit 2; }
mkdir -p "$PKGCACHE" "$CACHE_DIR"
PROBE="$HERE/fixtures/med-allow.json"   # 用真 FHIR 資源當探測；引擎初始化在驗證內容前，缺套件會印 Error fetching

is_hl7_official() { # $1=name  → 0 if allowed
  # Wilson 2026-10-27 准「packages.fhir.org 官方標準相依閉包」：官方標準 FHIR 發布前綴 + 已授權 tw 兩包。
  # 其餘(明顯私有/廠商專有/未知前綴)→回傳 1→呼叫端 STOP 回報(界限 5)。來源一律 packages.fhir.org(界限 1)。
  case "$1" in
    hl7.*|fhir.*|ihe.*|tw.gov.mohw.twcore|tw.iii.ltc) return 0 ;;
    *) return 1 ;;
  esac
}

# 探測須與 run-l2.sh 相同載入 -ig（否則漏掉 IG 的傳遞相依，如 tw.iii.ltc→hl7.terminology.r4#7.1.0）。
PROBE_IG=""
for key in "hl7.terminology.r4#7.4.0" "hl7.fhir.uv.extensions.r4#5.3.0" "tw.gov.mohw.twcore#1.0.0" "tw.iii.ltc#1.1.0"; do
  [[ -s "$CACHE_DIR/$key.tgz" ]] && PROBE_IG="$PROBE_IG -ig /work/cache/$key.tgz"
done
resolved=()
for ((i=1; i<=MAXIT; i++)); do
  echo "[deps] iteration $i：離線探測引擎＋IG 載入 ..."
  out="$(MSYS_NO_PATHCONV=1 docker run --rm --network none --user "$RUN_UID:$RUN_UID" \
      -v "$PKG_ROOT":/work/pkg:ro -v "$CACHE_DIR":/work/cache:ro -v "$PKGCACHE":/home/ubuntu/.fhir/packages \
      --entrypoint sh "$IMAGE" -c \
      "java -jar /validator/validator_cli.jar /work/pkg/l2/fixtures/med-allow.json -version 4.0.1 -tx n/a $PROBE_IG" 2>&1 || true)"
  # 初始化成功的判準：沒有「Unable to load validationEngine」。(內容驗證錯誤不算初始化失敗)
  if ! grep -q "Unable to load validationEngine" <<<"$out"; then
    echo "[deps] 引擎初始化成功（無缺套件），共解 ${#resolved[@]} 個：${resolved[*]:-無}"
    printf '{"resolvedAt":"%s","packages":[%s]}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      "$(IFS=,; echo "${resolved[*]/#/\"}" | sed 's/"/"/g')" > "$DEPLOG" 2>/dev/null || true
    exit 0
  fi
  # 抓最後一個「Installing <id>#<ver> to the package cache」＝正在裝卻失敗的那個
  miss="$(grep -oE "Installing [^ ]+ to the package cache" <<<"$out" | tail -1 | sed -E 's/Installing (.*) to the package cache/\1/')"
  [[ -n "$miss" ]] || { echo "[deps] 初始化失敗但無法解析缺套件；原始輸出：" >&2; echo "$out" | tail -20 >&2; exit 31; }
  name="${miss%%#*}"; ver="${miss##*#}"
  echo "[deps] 引擎要求缺套件：$miss"
  if ! is_hl7_official "$name"; then
    echo "STOP：引擎要求非 HL7 官方套件 '$miss'（前綴 $name）→界限 3，回控制中樞（可能要 Wilson）。" >&2
    exit 30
  fi
  # 無版本（?/null/空）：先抓 packages.fhir.org/<name> metadata 解 dist-tags.latest，再抓該版 tgz（控制中樞准 A：伺服器決定版本但立刻釘死）
  tmptgz="$CACHE_DIR/.dl-$name.tgz"
  if [[ "$ver" == "?" || "$ver" == "null" || -z "$ver" ]]; then
    meta="$CACHE_DIR/.meta-$name.json"
    curl -fsSL --retry 2 -o "$meta" "https://packages.fhir.org/$name" || { echo "META_FETCH_FAILED $name" >&2; exit 5; }
    ver="$(node -e "try{console.log((JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dist-tags']||{}).latest||'')}catch(e){console.log('')}" "$meta")"
    rm -f "$meta"
    [[ -n "$ver" ]] || { echo "LATEST_RESOLVE_FAIL $name" >&2; exit 7; }
    echo "[deps] $name 解出 latest=$ver"
  fi
  url="https://packages.fhir.org/$name/$ver"
  echo "[deps] 下載 HL7 官方套件 $name (ver=$ver) <- $url"
  curl -fsSL --retry 2 -o "$tmptgz" "$url" && [[ -s "$tmptgz" ]] || { echo "DOWNLOAD_FAILED $name" >&2; exit 5; }
  tar -tzf "$tmptgz" >/dev/null 2>&1 || { echo "NOT_A_TGZ $name" >&2; exit 5; }
  # $ver 此時必為確定值（顯式，或無版本時由 metadata dist-tags.latest 解出），直接據以命名釘死。
  # 交叉核對：tgz 內 package.json 的版本應與 $ver 一致（防伺服器回錯版）。
  tver="$(tar -xzOf "$tmptgz" package/package.json 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).version||"")}catch(e){console.log("")}})')"
  [[ "$tver" == "$ver" ]] || { echo "VERSION_MISMATCH $name：url=$ver tgz=$tver" >&2; exit 7; }
  id="$name#$ver"; tgz="$CACHE_DIR/$id.tgz"; mv -f "$tmptgz" "$tgz"
  sha="$(sha256sum "$tgz" | cut -d' ' -f1)"
  mkdir -p "$PKGCACHE/$id"; tar -xzf "$tgz" -C "$PKGCACHE/$id"
  [[ -f "$PKGCACHE/$id/package/package.json" ]] || { echo "EXTRACT_FAIL $id" >&2; exit 6; }
  echo "[deps] 已釘 $id sha256=$sha"
  resolved+=("$id=$sha")
done
echo "STOP：達 $MAXIT 輪上限仍未收斂（防無窮迴圈），回控制中樞。" >&2
exit 32
