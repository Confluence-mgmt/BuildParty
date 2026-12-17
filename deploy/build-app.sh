#!/usr/bin/env bash
# Build stage of the Dockerfile (T-17): install and build every part of the
# app that is in the repo, in dependency order. Parts added by parallel tasks
# (server/app from T-10, app/web/package.json from T-11) are built when they
# exist, so the image works before and after they merge.
set -euo pipefail
cd "${1:-/app}"
npmci() { npm ci --no-audit --no-fund --loglevel=error "$@"; }

echo "== shared packages (root workspace)"
npmci
npm run build

echo "== server/harness (with its gates and flow neighbours)"
for dir in server/harness server/gates server/flow; do
  [ -f "$dir/package.json" ] && (cd "$dir" && npmci --omit=dev)
done

echo "== agents, asset router, accounts, game store, gallery and safety the party server runs (T-12..T-14, T-16, T-21, T-25, T-27, T-28, T-29, T-31)"
for dir in server/assets server/auth server/gamestore server/gallery server/safety server/agents/buddy server/agents/director server/agents/producer server/agents/feedback server/agents/callout; do
  [ -f "$dir/package.json" ] && (cd "$dir" && npmci --omit=dev)
done

if [ -f server/worlds/package.json ]; then
  echo "== server/worlds (T-24 world saves; the party server imports it)"
  (cd server/worlds && npmci --omit=dev)
fi

if [ -f server/app/package.json ]; then
  echo "== server/app (party server)"
  (cd server/app && npmci)
  if node -e 'process.exit(require("./server/app/package.json").scripts?.build ? 0 : 1)'; then
    (cd server/app && npm run build)
  fi
else
  echo "== server/app not in the repo yet (T-10): the fallback server runs"
fi

if [ -f app/web/package.json ]; then
  echo "== app/web (web client)"
  (cd app/web && npmci && npm run build)
  test -f app/web/dist/index.html
  rm -rf app/web/node_modules
else
  echo "== app/web has no package.json: served as plain files"
fi

# The Agent SDK ships its CLI for glibc and musl; the image is glibc (Debian),
# so the musl copy (about 300 MB) is dead weight.
if ldd --version 2>&1 | grep -qi 'glibc\|gnu libc'; then
  rm -rf server/*/node_modules/@anthropic-ai/*-musl server/agents/*/node_modules/@anthropic-ai/*-musl
fi

# Shared packages only need dist/ and their runtime deps from here on.
npm prune --omit=dev --no-audit --no-fund --loglevel=error
