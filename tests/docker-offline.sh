#!/usr/bin/env bash
# Proves the container works with no internet and keeps its data across re-creation.
#
#   1. builds a synthetic card library on the host (no downloads)
#   2. starts the image on an *internal* Docker network (no route to the outside)
#   3. checks the container really cannot reach the internet
#   4. runs the asset tool's offline commands inside the container
#   5. runs the end-to-end suite against it (the browser is also denied outside requests)
#   6. deletes and re-creates the container, then checks the collection is still there
#
# Usage: tests/docker-offline.sh            (needs: docker, pnpm install, playwright browsers)
#        IMAGE=other:tag tests/docker-offline.sh

set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=${IMAGE:-pokemon-card-museum:latest}
NAME=museum-offline-test-$$
NETWORK=$NAME-net
WORK=$(mktemp -d "${TMPDIR:-/tmp}/museum-offline.XXXXXX")
# The administrator the end-to-end suite signs in as (tests/e2e/account.js).
ADMIN_USERNAME=${E2E_USERNAME:-curator}
ADMIN_PASSWORD=${E2E_PASSWORD:-opening-night}

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  echo "(test library left in $WORK)"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }

start() {
  docker run -d --name "$NAME" --network "$NETWORK" --user "$(id -u):$(id -g)" \
    -e ADMIN_USERNAME="$ADMIN_USERNAME" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    -v "$WORK/assets:/data/assets" -v "$WORK/userdata:/data/userdata" "$IMAGE" >/dev/null
  IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$NAME")
  for _ in $(seq 1 40); do
    curl -fs "http://$IP:8080/api/health" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  docker logs "$NAME"
  echo "container did not become healthy" >&2
  return 1
}

step "1. synthetic library"
node tests/fixtures/build.js "$WORK/assets"
mkdir -p "$WORK/userdata"

step "2. container on an internal network"
docker network create --internal "$NETWORK" >/dev/null
start
echo "running at http://$IP:8080"

step "3. the container has no internet"
docker exec "$NAME" node -e "
  fetch('https://example.com', { signal: AbortSignal.timeout(6000) }).then(
    () => { console.log('FAIL: the container reached the internet'); process.exit(1); },
    (error) => console.log('ok: outbound request failed (' + (error.cause?.code ?? error.name) + ')'),
  )"

step "4. asset tool, offline"
docker exec "$NAME" museum assets verify --all
docker exec "$NAME" museum assets index

step "5. end-to-end suite against the container"
BASE_URL="http://$IP:8080" pnpm exec playwright test

step "6. re-create the container; the collection must survive"
docker rm -f "$NAME" >/dev/null
start
curl -fs -c "$WORK/cookies" -H 'content-type: application/json' \
  -d "{\"username\":\"$ADMIN_USERNAME\",\"password\":\"$ADMIN_PASSWORD\"}" "http://$IP:8080/api/session" >/dev/null
binders=$(curl -fs -b "$WORK/cookies" "http://$IP:8080/api/binders")
cards=$(curl -fs -b "$WORK/cookies" "http://$IP:8080/api/overview")
echo "$binders" | grep -q '"name":"Test Binder"' || { echo "FAIL: binder lost: $binders" >&2; exit 1; }
echo "$cards" | grep -q '"cards":36' || { echo "FAIL: library lost: $cards" >&2; exit 1; }
echo "ok: binder and library are intact after re-creating the container"

printf '\nAll offline checks passed.\n'
