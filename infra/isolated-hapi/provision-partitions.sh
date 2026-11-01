#!/usr/bin/env bash
set -euo pipefail

# 隔離環境專用 break-glass provisioning：先用官方 stock HAPI 建立 partition，
# 再切回含 SMART 攔截器的 custom image。不得對正式 compose 執行。

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd -P)"
PROJECT="ltcsng-isohapi"
COMPOSE_FILE="$REPO_ROOT/infra/isolated-hapi/docker-compose.isolated.yml"
BASE_URL="http://127.0.0.1:18120/fhir"
OVERRIDE="$(mktemp)"
RESPONSE_FILE="$(mktemp)"
stock_active=0
cleanup() {
  if [ "$stock_active" -eq 1 ]; then
    echo "[provision] failure/interruption: restoring custom HAPI" >&2
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" -f "$OVERRIDE" rm -sf iso-hapi >/dev/null 2>&1 || true
    docker rm -f iso-hapi >/dev/null 2>&1 || true
    docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d iso-hapi >/dev/null 2>&1 || echo "[provision] RED: custom HAPI restore failed" >&2
  fi
  rm -f "$OVERRIDE" "$RESPONSE_FILE"
}
trap cleanup EXIT

expected_services="$(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" config --services)"
service_count=0
for service in $expected_services; do
  service_count=$((service_count + 1))
  case "$service" in iso-hapi|iso-pg|iso-keycloak) ;; *) echo "refusing unexpected compose service: $service" >&2; exit 2 ;; esac
done
[ "$service_count" -eq 3 ] || { echo "refusing incomplete isolated compose service set" >&2; exit 2; }
compose_config="$(docker compose -p "$PROJECT" -f "$COMPOSE_FILE" config)"
printf '%s\n' "$compose_config" | grep -F 'image: ltcsng-hapi-auth:' >/dev/null || { echo "refusing non-custom isolated HAPI image" >&2; exit 2; }
printf '%s\n' "$compose_config" | grep -F 'published: "18120"' >/dev/null || { echo "refusing missing isolated HAPI port" >&2; exit 2; }

cat >"$OVERRIDE" <<'YAML'
services:
  iso-hapi:
    image: hapiproject/hapi:v7.4.0
    environment:
      hapi.fhir.custom-interceptor-classes: ""
YAML

echo "[provision] stopping custom HAPI (isolated project only)"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" rm -sf iso-hapi >/dev/null 2>&1 || true
docker rm -f iso-hapi >/dev/null 2>&1 || true
echo "[provision] starting stock HAPI for partition setup"
stock_active=1
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" -f "$OVERRIDE" up -d iso-hapi >/dev/null

for _ in $(seq 1 90); do
  if curl -fsS "$BASE_URL/metadata" >/dev/null 2>&1; then break; fi
  sleep 2
done
curl -fsS "$BASE_URL/metadata" >/dev/null

create_partition() {
  local name="$1" id="$2" status
  status="$(curl -sS -o "$RESPONSE_FILE" -w '%{http_code}' \
    -X POST "$BASE_URL/DEFAULT/\$partition-management-create-partition" \
    -H 'Content-Type: application/fhir+json' \
    --data "{\"resourceType\":\"Parameters\",\"parameter\":[{\"name\":\"id\",\"valueInteger\":$id},{\"name\":\"name\",\"valueCode\":\"$name\"}]}" )"
  case "$status" in
    200|201|204|409) echo "[provision] $name: HTTP $status" ;;
    *) echo "[provision] $name failed: HTTP $status" >&2; cat "$RESPONSE_FILE" >&2 || true; exit 1 ;;
  esac
  curl -fsS "$BASE_URL/$name/metadata" >/dev/null || { echo "[provision] $name metadata verification failed" >&2; exit 1; }
}

create_partition tenant-A 1
create_partition tenant-B 2

echo "[provision] switching back to custom HAPI image"
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" -f "$OVERRIDE" rm -sf iso-hapi >/dev/null
docker rm -f iso-hapi >/dev/null 2>&1 || true
docker compose -p "$PROJECT" -f "$COMPOSE_FILE" up -d iso-hapi >/dev/null
for _ in $(seq 1 90); do
  if curl -fsS "$BASE_URL/metadata" >/dev/null 2>&1; then break; fi
  sleep 2
done
curl -fsS "$BASE_URL/metadata" >/dev/null || { echo "[provision] custom HAPI readiness failed" >&2; exit 1; }
stock_active=0
echo "[provision] complete; run integration tests with HAPI_PARTITIONS_PREPROVISIONED=1"
