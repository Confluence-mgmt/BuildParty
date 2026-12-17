#!/usr/bin/env bash
# Build a game's server image, push it to Edgegap's registry and register it
# as application version "<game>-<version>" (T-22, decision 0022).
#
# Usage: server/gamehost/bin/edgegap-push.sh <game> [version]   (from anywhere)
# Needs: EDGEGAP_TOKEN (API), EDGEGAP_REGISTRY_USER and EDGEGAP_REGISTRY_TOKEN
# (registry login from the Edgegap dashboard, Container Registry page),
# EDGEGAP_ORG (the registry project path, registry.edgegap.com/<org>/...),
# optional EDGEGAP_APP (buildparty-worlds). Without EDGEGAP_TOKEN it skips
# cleanly with exit 0: Edgegap is the scale-out path, not needed today.
#
# API field names for app versions follow docs.edgegap.com as read on
# 2026-12-17 and were not tried live (no token yet): check the first run.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
GAME=${1:?usage: edgegap-push.sh <game> [version]}
VERSION=${2:-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo main)}
APP=${EDGEGAP_APP:-buildparty-worlds}
API=${EDGEGAP_API:-https://api.edgegap.com}

if [ -z "${EDGEGAP_TOKEN:-}" ]; then
  echo "edgegap-push: skipped, no EDGEGAP_TOKEN (games run locally in the app image)"
  exit 0
fi
: "${EDGEGAP_ORG:?EDGEGAP_ORG is needed (registry.edgegap.com/<org>/...)}"
: "${EDGEGAP_REGISTRY_USER:?EDGEGAP_REGISTRY_USER is needed}"
: "${EDGEGAP_REGISTRY_TOKEN:?EDGEGAP_REGISTRY_TOKEN is needed}"
[[ "$GAME" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$ ]] || { echo "bad game name $GAME" >&2; exit 64; }
[ -f "$ROOT/games/$GAME/addons/bp_net/net.gd" ] || { echo "games/$GAME is not a multiplayer game (no Net addon)" >&2; exit 64; }

NAME=$(printf '%s-%s' "$GAME" "$VERSION" | tr -c 'A-Za-z0-9._-' '-' | cut -c1-64)
REPO="$EDGEGAP_ORG/$APP"
IMAGE="registry.edgegap.com/$REPO:$NAME"

echo "== build $IMAGE"
docker build -f "$ROOT/server/gamehost/edgegap/Dockerfile" --build-arg "GAME=$GAME" -t "$IMAGE" "$ROOT"
echo "== push"
printf '%s' "$EDGEGAP_REGISTRY_TOKEN" | docker login registry.edgegap.com -u "$EDGEGAP_REGISTRY_USER" --password-stdin
docker push "$IMAGE"

echo "== register app version $APP/$NAME"
body=$(node -e '
  const [name, repo, tag] = process.argv.slice(1);
  console.log(JSON.stringify({
    name, docker_repository: "registry.edgegap.com", docker_image: repo, docker_tag: tag,
    req_cpu: 256, req_memory: 512, // [guess] a 2D world; raise for 3D kits
    max_duration: 360,             // minutes; the app stops idle worlds sooner
    ports: [{ port: 9080, protocol: "WS", to_check: true, tls_upgrade: true, name: "gameport" }],
  }));' "$NAME" "$REPO" "$NAME")
code=$(curl -sS -o /tmp/edgegap-version.json -w '%{http_code}' -X POST \
  -H "authorization: token $EDGEGAP_TOKEN" -H 'content-type: application/json' \
  -d "$body" "$API/v1/app/$APP/version")
cat /tmp/edgegap-version.json; echo
case "$code" in
  200|201) echo "PASS: $APP version $NAME registered" ;;
  409) echo "version $NAME already exists: kept" ;;
  *) echo "FAIL: Edgegap answered $code" >&2; exit 1 ;;
esac
