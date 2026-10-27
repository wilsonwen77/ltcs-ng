#!/usr/bin/env bash
# Task D — L2 離線驗證「釘版 cache 佈建」腳本（連網步驟、權限閘）
# ------------------------------------------------------------------------------
# 本腳本會「連網下載」4 個缺的官方 FHIR 套件，屬權限閘動作，且牴觸 Wilson
# 2026-10-22「IG 套件最後再補、暫緩載入」指示。因此：
#   預設拒跑；必須 Wilson 解禁後，以 L2_PROVISION_AUTHORIZED=1 明確啟用才執行。
# 一次佈建後，run-l2.sh 即可 --network none 離線驗證（驗證當下不連網）。
#
# 作法（fail-closed）：
#   1) 把既有 infra/ig-packages/tw.iii.ltc.tgz 複製進 cache（校其已知 sha256）。
#   2) 從官方 packages.fhir.org 下載 4 套件到 cache。
#   3) 對每個下載檔計算 sha256，寫入 expected-assets.provisioned.json（TOFU）。
#      —— 不臆測 hash；下載值需人工/hub 事後對官方公布值覆核。
#   4) 任一下載失敗/檔案為空 → 該套件標 unknown、整體 exit 非 0，不留半套 cache 假象。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_ROOT="$(cd "$HERE/.." && pwd)"                 # packages/fhir-ig
REPO_ROOT="$(cd "$PKG_ROOT/../.." && pwd)"         # D:/life/ltcs-ng
CACHE_DIR="$HERE/cache"
LOCK="$HERE/expected-assets.lock.json"
PROVISIONED="$HERE/expected-assets.provisioned.json"

if [[ "${L2_PROVISION_AUTHORIZED:-0}" != "1" ]]; then
  echo "REFUSED: 連網下載屬權限閘＋牴觸 Wilson「最後再補」指示。" >&2
  echo "        需 Wilson 解禁後執行：L2_PROVISION_AUTHORIZED=1 bash $0" >&2
  exit 10
fi

mkdir -p "$CACHE_DIR"
command -v node >/dev/null || { echo "need node" >&2; exit 2; }

# 1) tw.iii.ltc：從 infra 複製 + 校已知 sha256
TW_SRC="$REPO_ROOT/infra/ig-packages/tw.iii.ltc.tgz"
TW_EXPECT="6c6598da7610412821a5f3e9608322865d62d0a3b5e41571483aad021049b842"
if [[ -f "$TW_SRC" ]]; then
  cp "$TW_SRC" "$CACHE_DIR/tw.iii.ltc#1.1.0.tgz"
  got="$(sha256sum "$CACHE_DIR/tw.iii.ltc#1.1.0.tgz" | cut -d' ' -f1)"
  [[ "$got" == "$TW_EXPECT" ]] || { echo "TW_LTC_HASH_MISMATCH got=$got" >&2; exit 4; }
else
  echo "MISSING infra/ig-packages/tw.iii.ltc.tgz" >&2; exit 4
fi

# 2+3) 下載 4 套件（官方 FHIR package registry）+ TOFU sha256
declare -A PKGS=(
  ["hl7.fhir.r4.core#4.0.1"]="https://packages.fhir.org/hl7.fhir.r4.core/4.0.1"
  ["hl7.terminology.r4#7.4.0"]="https://packages.fhir.org/hl7.terminology.r4/7.4.0"
  ["hl7.fhir.uv.extensions.r4#5.3.0"]="https://packages.fhir.org/hl7.fhir.uv.extensions.r4/5.3.0"
  ["tw.gov.mohw.twcore#1.0.0"]="https://packages.fhir.org/tw.gov.mohw.twcore/1.0.0"
)
declare -A OBTAINED
fail=0
for key in "${!PKGS[@]}"; do
  url="${PKGS[$key]}"
  out="$CACHE_DIR/$key.tgz"
  echo "[provision] GET $key <- $url"
  if curl -fsSL --retry 2 -o "$out" "$url" && [[ -s "$out" ]]; then
    OBTAINED["$key"]="$(sha256sum "$out" | cut -d' ' -f1)"
  else
    echo "DOWNLOAD_FAILED $key" >&2; OBTAINED["$key"]="unknown"; fail=1
  fi
done

# 寫 provisioned 記錄（TOFU，供覆核）
{
  echo "{"
  echo "  \"provisionedAt\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
  echo "  \"note\": \"obtainedSha256 為下載當下實測(trust-on-first-use)，需對官方公布值覆核\","
  echo "  \"packages\": {"
  echo "    \"tw.iii.ltc#1.1.0\": \"$TW_EXPECT\","
  first=1
  for key in "${!OBTAINED[@]}"; do
    [[ $first -eq 1 ]] && first=0 || echo ","
    printf '    "%s": "%s"' "$key" "${OBTAINED[$key]}"
  done
  echo ""
  echo "  }"
  echo "}"
} > "$PROVISIONED"

echo "[provision] wrote $PROVISIONED"
[[ $fail -eq 0 ]] || { echo "PROVISION_INCOMPLETE：有套件下載失敗，cache 不完整→run-l2.sh 將判 unknown" >&2; exit 5; }

# 4) 建離線 package cache：validator 以 -version 載 R4 core 時會連 package server，
#    故解壓成 ~/.fhir/packages 佈局(<id>#<ver>/package/)，run-l2.sh 掛入後核心即離線載。
PKGCACHE="$HERE/pkgcache"
rm -rf "$PKGCACHE"; mkdir -p "$PKGCACHE"
for tgz in "$CACHE_DIR"/*.tgz; do
  base="$(basename "$tgz" .tgz)"; mkdir -p "$PKGCACHE/$base"; tar -xzf "$tgz" -C "$PKGCACHE/$base"
done
[[ -f "$PKGCACHE/hl7.fhir.r4.core#4.0.1/package/package.json" ]] || { echo "PKGCACHE_BUILD_FAIL r4.core 缺" >&2; exit 6; }
echo "[provision] pkgcache 已建（$(ls "$PKGCACHE" | wc -l) 套件）"
echo "[provision] OK：5 套件齊 + pkgcache 就緒，可執行 run-l2.sh 離線驗證"
