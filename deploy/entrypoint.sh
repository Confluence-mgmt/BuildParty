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
  chmod 0700 "$DATA_DIR"
  # T-26c (decision 0026c): the sandbox supervisor stays root to start party
  # game code as bpgame uids in their own namespaces; it takes requests only
  # from the app's group, and only for Godot. Everything else is the app, as
  # node, with no capabilities. When the host cannot isolate (a container
  # without CAP_SYS_ADMIN, see docker-compose.yml) it says so and exits:
  # worlds and exports then fail closed, the rest of the app still runs.
  if [ "${BP_SANDBOX:-}" != "off" ] && [ -n "${BP_SANDBOX_SOCKET:-}" ]; then
    BP_SANDBOX_COMMANDS=${BP_SANDBOX_COMMANDS:-$GODOT} BP_APP_UID=$(id -u "$APP_USER") BP_APP_GID=$(id -g "$APP_USER") \
      node --experimental-strip-types --no-warnings=ExperimentalWarning /app/server/sandbox/src/supervisor.ts &
    i=0
    while [ ! -S "$BP_SANDBOX_SOCKET" ] && [ "$i" -lt 100 ] && kill -0 "$!" 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
    [ -S "$BP_SANDBOX_SOCKET" ] || echo "entrypoint: the sandbox supervisor did not start: party game code will not run (worlds, web exports)" >&2
  fi
  exec setpriv --reuid="$APP_USER" --regid="$APP_USER" --init-groups --bounding-set=-all --no-new-privs \
    env HOME=/home/node "$0" "$@"
fi
# Started as another user: no supervisor, so no "uid" mode (the app tries user namespaces).
if [ -n "${BP_SANDBOX_SOCKET:-}" ] && [ ! -S "$BP_SANDBOX_SOCKET" ]; then unset BP_SANDBOX_SOCKET; fi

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
