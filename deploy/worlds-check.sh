#!/usr/bin/env bash
# Compose test for T-22 (run by deploy/ci-image.sh, or alone against a running
# `docker compose -p bp-ci` stack): two parties each get their own game world.
#
#  1. Creates parties A and B, the host starts each one's world
#     (POST /parties/:id/game), both reach "running".
#  2. Inside the container, a headless Godot client per party joins through
#     the app's own /play/:partyId proxy (port 2567, like a phone would) with
#     its party's game token, using mp-smoke's ci driver (--ci-hold).
#  3. A client with party A's token knocks on party B's world: refused.
#  4. Each world's log shows exactly its own one player; each party counts 1
#     player; the world's Web export is served at /worlds/mp-smoke/; no game
#     server runs as root.
set -euo pipefail
cd "$(dirname "$0")/.."
BP_PORT=${BP_PORT:-2567}
BASE=http://localhost:$BP_PORT
dc() { docker compose -p "${BP_COMPOSE_PROJECT:-bp-ci}" "$@"; }
tmp=$(mktemp -d)
trap 'dc exec -T app sh -c "pkill -f ci-out=/tmp/wc- || true" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
fail() { echo "WORLDS FAIL: $*" >&2; exit 1; }
json() { node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); const v=process.argv[1].split(".").reduce((a,k)=>a==null?a:a[k],o); console.log(typeof v==="object"?JSON.stringify(v):v)' "$1"; }

party() {
  curl -fsS -X POST -H 'content-type: application/json' -d '{"hostName":"Ana"}' "$BASE/parties"
}
start_world() { # partyId hostToken
  curl -fsS -X POST -H 'content-type: application/json' -H "authorization: Bearer $2" -d '{}' "$BASE/parties/$1/game"
}
status() { curl -fsS "$BASE/parties/$1/game"; }
wait_running() {
  for _ in $(seq 1 120); do
    s=$(status "$1" | json status)
    [ "$s" = running ] && return 0
    [ "$s" = crashed ] && fail "world of $1 crashed: $(status "$1")"
    sleep 0.5
  done
  fail "world of $1 not running after 60 s: $(status "$1")"
}
ticket() { # partyId hostToken: a member ticket for the /play proxy (T-32a)
  curl -fsS -X POST -H 'content-type: application/json' -H "authorization: Bearer $2" -d '{}' "$BASE/parties/$1/ticket" | json ticket
}
client() { # name partyId token mode ticket
  dc exec -T -u node app sh -c "XDG_DATA_HOME=/tmp/wc-$1/user timeout 120 \"\$GODOT\" --headless --path /app/worlds/mp-smoke/project -- '--url=ws://127.0.0.1:2567/play/$2?ticket=$5&token=$3' --ci-out=/tmp/wc-$1 $4 > /tmp/wc-$1.log 2>&1; echo \$? > /tmp/wc-$1.exit" &
}
state() { dc exec -T -u node app sh -c "cat /tmp/wc-$1/state.json 2>/dev/null" || true; }
logs() { # partyId hostToken
  curl -fsS -H "authorization: Bearer $2" "$BASE/parties/$1/game/logs?limit=500" | node -e 'for (const l of JSON.parse(require("fs").readFileSync(0,"utf8")).lines) console.log(l.stream + " " + l.line)'
}

echo "== worlds: two parties"
party > "$tmp/a"; party > "$tmp/b"
A=$(json partyId < "$tmp/a"); AH=$(json hostToken < "$tmp/a")
B=$(json partyId < "$tmp/b"); BH=$(json hostToken < "$tmp/b")
TA=$(start_world "$A" "$AH" | json token)
TB=$(start_world "$B" "$BH" | json token)
[ -n "$TA" ] && [ -n "$TB" ] && [ "$TA" != "$TB" ] || fail "game tokens missing or equal"
status "$A" | grep -q '"token"' && fail "public world status leaks the token"
wait_running "$A"; wait_running "$B"
echo "ok   both worlds running"

echo "== /play without a member ticket is refused before it takes a slot (T-32a)"
c=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "$BASE/play/$A" || true)
[ "$c" = 401 ] || fail "/play without a ticket returned $c, want 401"
echo "ok   no ticket, no slot"
KA=$(ticket "$A" "$AH"); KB=$(ticket "$B" "$BH")
[ -n "$KA" ] && [ -n "$KB" ] || fail "no member tickets"

echo "== a player per party through /play/:partyId"
client a "$A" "$TA" --ci-hold "$KA"
client b "$B" "$TB" --ci-hold "$KB"
for _ in $(seq 1 120); do
  if state a | grep -q '"joined": true' && state b | grep -q '"joined": true'; then break; fi
  sleep 0.5
done
state a | grep -q '"joined": true' || { dc exec -T app cat /tmp/wc-a.log || true; fail "party A's player did not join its world"; }
state b | grep -q '"joined": true' || { dc exec -T app cat /tmp/wc-b.log || true; fail "party B's player did not join its world"; }
echo "ok   each party's player joined"

logs "$A" "$AH" > "$tmp/la"; logs "$B" "$BH" > "$tmp/lb"
pa=$(grep -oE 'port [0-9]+' "$tmp/la" | head -1); pb=$(grep -oE 'port [0-9]+' "$tmp/lb" | head -1)
[ -n "$pb" ] || { cat "$tmp/lb"; fail "party B's world logged no port"; }

echo "== party A's ticket on party B's world, past the proxy (T-24d)"
# Defence in depth: straight to B's game server inside the container (the
# /play proxy would refuse A's ticket on /play/B first), with A's ticket and
# B's game token. B's world checks the ticket itself and refuses it.
dc exec -T -u node app sh -c "XDG_DATA_HOME=/tmp/wc-x/user timeout 120 \"\$GODOT\" --headless --path /app/worlds/mp-smoke/project -- '--url=ws://127.0.0.1:${pb#port }/?ticket=$KA&token=$TB' --ci-out=/tmp/wc-x --ci-expect-reject > /tmp/wc-x.log 2>&1; echo \$? > /tmp/wc-x.exit" &
for _ in $(seq 1 120); do
  [ -n "$(dc exec -T app sh -c 'cat /tmp/wc-x.exit 2>/dev/null' || true)" ] && break
  sleep 0.5
done
[ "$(dc exec -T app sh -c 'cat /tmp/wc-x.exit 2>/dev/null' | tr -d '[:space:]')" = 0 ] || { dc exec -T app cat /tmp/wc-x.log || true; fail "the intruder client was not refused cleanly"; }
state x | grep -q '"reason": "refused"' || fail "the intruder was not refused by the server: $(state x)"
echo "ok   refused"

logs "$A" "$AH" > "$tmp/la"; logs "$B" "$BH" > "$tmp/lb"
ja=$(grep -c 'joined' "$tmp/la" || true); jb=$(grep -c 'joined' "$tmp/lb" || true)
[ "$ja" = 1 ] || { cat "$tmp/la"; fail "party A's world logged $ja joins, want 1"; }
[ "$jb" = 1 ] || { cat "$tmp/lb"; fail "party B's world logged $jb joins, want 1"; }
# T-26c: every world checks tickets with the one public key, so A's ticket is genuine but names party A.
grep -qE 'refused peer [0-9]+: wrong-party' "$tmp/lb" || { cat "$tmp/lb"; fail "party B's world has no wrong-party refusal line for A's ticket"; }
grep -q 'refused peer' "$tmp/la" && fail "the intruder reached party A's world"
grep -q 'world tickets for party' "$tmp/lb" || { cat "$tmp/lb"; fail "party B's world does not require tickets"; }
[ "$pa" != "$pb" ] || fail "both worlds on the same $pa"
for p in "$A" "$B"; do
  n=$(status "$p" | json players)
  [ "$n" = 1 ] || fail "party $p counts $n players, want 1"
done
echo "ok   separate worlds: A on $pa, B on $pb, one player each"

c=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/worlds/mp-smoke/index.html")
[ "$c" = 200 ] || fail "GET /worlds/mp-smoke/index.html returned $c"
echo "ok   web build at /worlds/mp-smoke/"

root=$(dc top app | awk 'NR==1 { for (i = 1; i <= NF; i++) if ($i == "UID") c = i; next } c && ($c == "root" || $c == "0")' | grep -v -e docker-init -e 'sandbox/src/supervisor.ts' -e 'unshare --mount --pid' || true)
[ -z "$root" ] || fail "processes running as root: $root"
# Read the whole list first: `dc top | grep -q` under pipefail fails when grep
# exits on the first match and docker compose gets SIGPIPE writing the rest.
procs=$(dc top app)
grep -q -- '--server' <<<"$procs" || { echo "$procs"; fail "no game server process in the container"; }
echo "PASS: worlds: 2 parallel parties, separate Godot worlds through /play/:partyId"
