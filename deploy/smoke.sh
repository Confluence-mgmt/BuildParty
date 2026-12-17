#!/usr/bin/env bash
# HTTP smoke test for a running BuildParty app (T-17): local compose, CI or a
# deployed URL. Usage: deploy/smoke.sh [base-url]   (default http://localhost:2567)
#
# Checks /health and the web build. Creates a party through the API when the
# party server is in the repo (server/app, T-10) or BP_REQUIRE_PARTY=1; with
# BP_PARTY_FILE it saves the created party, and BP_CHECK_PARTY_FILE checks a
# saved party still resolves (persistence across a restart). BP_SKIP_PARTY=1
# never creates a party (for checks against production).
set -euo pipefail
BASE=${1:-http://localhost:2567}
BASE=${BASE%/}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
code() { curl -sS -o "$tmp/body" -w '%{http_code}' "$@" || echo 000; }

echo "smoke: $BASE"
c=$(code "$BASE/health")
[ "$c" = 200 ] || fail "GET /health returned $c: $(cat "$tmp/body" 2>/dev/null)"
node -e 'const b=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(b.ok!==true) process.exit(1)' "$tmp/body" \
  || fail "GET /health body is not {ok:true}: $(cat "$tmp/body")"
echo "ok   GET /health -> $(cat "$tmp/body")"

c=$(code "$BASE/")
[ "$c" = 200 ] || fail "GET / returned $c"
grep -qi '<html' "$tmp/body" || fail "GET / is not an HTML page"
echo "ok   GET / -> web build"

if [ -n "${BP_CHECK_PARTY_FILE:-}" ]; then
  token=$(node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(new URL(p.inviteUrl).pathname.split("/").filter(Boolean).pop())' "$BP_CHECK_PARTY_FILE")
  c=$(code "$BASE/invite/$token")
  [ "$c" = 200 ] || fail "saved party's invite /invite/<token> returned $c after restart: $(cat "$tmp/body")"
  echo "ok   GET /invite/<token> -> party survived the restart"
fi

if [ "${BP_SKIP_PARTY:-}" = 1 ]; then
  echo "skip POST /parties (BP_SKIP_PARTY=1)"
elif [ "${BP_REQUIRE_PARTY:-}" = 1 ] || [ -f "$ROOT/server/app/package.json" ]; then
  c=$(code -X POST -H 'content-type: application/json' -d '{"hostName":"Smoke"}' "$BASE/parties")
  case "$c" in 200|201) ;; *) fail "POST /parties returned $c: $(cat "$tmp/body")" ;; esac
  node -e 'const b=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); for (const k of ["partyId","inviteUrl","hostToken"]) if (!b[k]) { console.error("missing "+k); process.exit(1) }' "$tmp/body" \
    || fail "POST /parties body lacks partyId, inviteUrl or hostToken: $(cat "$tmp/body")"
  [ -n "${BP_PARTY_FILE:-}" ] && cp "$tmp/body" "$BP_PARTY_FILE"
  echo "ok   POST /parties -> party created"
else
  echo "::notice title=T-17 smoke::party API check skipped: server/app (T-10) is not in the repo yet"
fi
echo "smoke: passed"
