#!/usr/bin/env bash
set -euo pipefail

# 隔離環境專用 break-glass provisioning：先用官方 stock HAPI 建立 partition，
# 再切回含 SMART 攔截器的 custom image。不得對正式 compose 執行。

PROJECT="${COMPOSE_PROJECT_NAME:-ltcsng-isohapi}"
COMPOSE_FILE="${COMPOSE_FILE:-infra/isolated-hapi/docker-compose.isolated.yml}"
BASE_URL="${HAPI_BASE_URL:-http://127.0.0.1:18120/fhir}"
OVERRIDE="$(mktemp)"
cleanup() { rm -f "$OVERRIDE"; }
trap cleanup EXIT

cat >"$OVERRIDE" <<'YAML'
services:
  iso-hapi:
    image: hapiproject/hapi:v7.4.0
    environment:
      hapi.fhir.custom-interceptor-classes: ""
YAML

echo "[provision] stopping custom HAPI (isolated project only)"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" stop iso-hapi >/dev/null 2>&1 || true
echo "[provision] starting stock HAPI for partition setup"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" -f "$OVERRIDE" up -d iso-hapi >/dev/null

for _ in $(seq 1 90); do
  if curl -fsS "$BASE_URL/metadata" >/dev/null 2>&1; then break; fi
  sleep 2
done
curl -fsS "$BASE_URL/metadata" >/dev/null

create_partition() {
  local name="$1" id="$2" status
  status="$(curl -sS -o /tmp/ltcsng-partition-response.json -w '%{http_code}' \
    -X POST "$BASE_URL/DEFAULT/\$partition-management-create-partition" \
    -H 'Content-Type: application/fhir+json' \
    --data "{\"resourceType\":\"Parameters\",\"parameter\":[{\"name\":\"id\",\"valueInteger\":$id},{\"name\":\"name\",\"valueCode\":\"$name\"}]}" )"
  case "$status" in
    200|201|204|409) echo "[provision] $name: HTTP $status" ;;
    *) echo "[provision] $name failed: HTTP $status" >&2; cat /tmp/ltcsng-partition-response.json >&2 || true; exit 1 ;;
  esac
}

create_partition tenant-A 1
create_partition tenant-B 2

echo "[provision] switching back to custom HAPI image"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" -f "$OVERRIDE" stop iso-hapi >/dev/null
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d iso-hapi >/dev/null
echo "[provision] complete; run integration tests with HAPI_PARTITIONS_PREPROVISIONED=1"
