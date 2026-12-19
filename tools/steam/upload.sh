#!/usr/bin/env bash
# T-45: upload a desktop export to Steam with SteamPipe, or skip.
#
#   tools/steam/upload.sh <desktop export dir> [--preview] [--set-live <beta branch>]
#
# Runs only when every one of these exists (Mike's Steamworks account, see
# docs/launch.md "Needs Mike"); otherwise it prints SKIP and exits 0:
#   STEAM_APP_ID, STEAM_DEPOT_WINDOWS, STEAM_DEPOT_LINUX, STEAM_DEPOT_MACOS
#   STEAM_BUILDER_USER   a Steam account with only the "Edit App Metadata"
#                        and "Publish App Changes To Steam" rights for this app
#   STEAM_CONFIG_VDF     base64 of that account's Steam/config/config.vdf after
#                        one interactive steamcmd login (Steam Guard), the
#                        login token Valve's docs recommend for build machines
# No password is ever used or stored. The token is written to a private
# temporary home for this run and deleted afterwards. STEAMCMD names the
# steamcmd binary (default: steamcmd on PATH).
# Borrowed from game-ci/steam-deploy (MIT): config.vdf login, builder account.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)

builds=${1:-}
[ -n "$builds" ] && [ -f "$builds/desktop.json" ] || { echo "usage: upload.sh <desktop export dir with desktop.json> [--preview] [--set-live <branch>]" >&2; exit 2; }
shift
preview=0
set_live=
while [ $# -gt 0 ]; do
  case "$1" in
    --preview) preview=1 ;;
    --set-live) set_live=${2:-}; shift ;;
    *) echo "upload.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

missing=()
for v in STEAM_APP_ID STEAM_DEPOT_WINDOWS STEAM_DEPOT_LINUX STEAM_DEPOT_MACOS STEAM_BUILDER_USER STEAM_CONFIG_VDF; do
  [ -n "${!v:-}" ] || missing+=("$v")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "SKIP: Steam upload off (no ${missing[*]}). The dry SteamPipe layout is tools/steam/steampipe.mjs layout; see the Steam feature page in the docs."
  exit 0
fi
if ! [[ "$STEAM_BUILDER_USER" =~ ^[A-Za-z0-9_]{3,64}$ ]]; then echo "FAIL: STEAM_BUILDER_USER is not a Steam account name" >&2; exit 1; fi
steamcmd=${STEAMCMD:-steamcmd}
command -v "$steamcmd" >/dev/null || { echo "FAIL: no steamcmd (set STEAMCMD or install it)" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"
args=(layout --builds "$builds" --out "$work/steam")
[ "$preview" = 1 ] || args+=(--real)
[ -n "$set_live" ] && args+=(--set-live "$set_live")
node "$HERE/steampipe.mjs" "${args[@]}"

# The login token, private to this run.
mkdir -p "$work/home/Steam/config"
umask 077
if ! printf '%s' "$STEAM_CONFIG_VDF" | base64 -d > "$work/home/Steam/config/config.vdf" 2>/dev/null || [ ! -s "$work/home/Steam/config/config.vdf" ]; then
  echo "FAIL: STEAM_CONFIG_VDF is not base64 of a config.vdf" >&2
  exit 1
fi

echo "Uploading $(node -e 'const m=require(process.argv[1]); console.log(`${m.title} ${m.version ?? ""}`)' "$builds/desktop.json") to Steam app $STEAM_APP_ID$([ "$preview" = 1 ] && echo " (preview: nothing is uploaded)")"
HOME="$work/home" "$steamcmd" +login "$STEAM_BUILDER_USER" +run_app_build "$work/steam/scripts/app_build.vdf" +quit
echo "PASS: steamcmd finished; logs in its BuildOutput (kept only for this run)"
