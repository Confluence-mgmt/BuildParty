#!/bin/sh
# BuildParty container entrypoint (T-17).
#
# Starts as root only to make the data volume writable (Fly.io and some VPS
# volumes mount root-owned), then drops to the unprivileged `node` user
# (uid 1000) for everything else. When the container is already started as a
# non-root user (compose `user:`, Kubernetes runAsUser), it just runs.
set -eu

DATA_DIR=$(dirname "${DATABASE_PATH:-/data/buildparty.sqlite}")
APP_USER=node

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown "$APP_USER:$APP_USER" "$DATA_DIR"
  exec setpriv --reuid="$APP_USER" --regid="$APP_USER" --init-groups \
    env HOME=/home/node "$0" "$@"
fi

# The web build: the T-11 React app (app/web/dist) when present, otherwise the
# plain app/web folder.
if [ -z "${WEB_DIR:-}" ]; then
  if [ -f /app/app/web/dist/index.html ]; then
    WEB_DIR=/app/app/web/dist
  else
    WEB_DIR=/app/app/web
  fi
  export WEB_DIR
fi

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

# The party server (T-10). Before it exists, a small fallback serves /health
# and the web build so the image, compose and deploy paths are proven early.
if [ -f /app/server/app/package.json ]; then
  cd /app/server/app
  exec npm start --silent
fi
echo "server/app not in this image yet (T-10): starting the fallback server" >&2
exec node /app/deploy/fallback-server.mjs
