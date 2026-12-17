#!/usr/bin/env bash
# The only way CI calls apt (T-15c). Hardens against mirrors answering 403
# and caches the downloaded .deb files so a later run needs no network.
#
#   apt-install.sh [-f list.txt] [package...]   install packages
#   apt-install.sh --update-only                 only the hardened apt-get update
#                                                (run it before tools that call
#                                                apt themselves, such as
#                                                playwright install --with-deps)
#   apt-install.sh --cache-key [-f list.txt] [package...]
#                                                print key=<cache key> for
#                                                actions/cache (append to
#                                                $GITHUB_OUTPUT)
#
# apt-get update: 3 tries with backoff, each with -o Acquire::Retries=3. On CI
# (CI=true), a source outside the Ubuntu archive that answers 403 is switched
# off for the rest of the job (we install only Ubuntu packages; the runner's
# packages.microsoft.com repo is the one seen failing), and an Ubuntu mirror
# that answers 403 twice is replaced by the fallback mirror. Off CI the
# sources are never edited.
#
# Cache: packages are downloaded into $BP_APT_CACHE (default
# ~/.cache/buildparty/apt) with a manifest of the package list. When the
# manifest matches, the cached .deb files are installed with dpkg -i and apt
# is not called at all. The cache key includes the runner image version, so a
# new image never installs stale files.
#
# Overrides (tests): BP_APT_GET, BP_APT_DPKG, BP_APT_DPKG_QUERY, BP_APT_SUDO,
# BP_APT_ETC, BP_APT_CACHE, BP_APT_BACKOFF (seconds, default 5),
# BP_APT_FALLBACK_MIRROR (default http://archive.ubuntu.com/ubuntu).
set -uo pipefail

ME=apt-install.sh
APT=${BP_APT_GET:-apt-get}
DPKG=${BP_APT_DPKG:-dpkg}
DPKG_QUERY=${BP_APT_DPKG_QUERY:-dpkg-query}
if [ "$(id -u)" = 0 ]; then SUDO=${BP_APT_SUDO-}; else SUDO=${BP_APT_SUDO-sudo}; fi
ETC=${BP_APT_ETC:-/etc/apt}
CACHE=${BP_APT_CACHE:-$HOME/.cache/buildparty/apt}
BACKOFF=${BP_APT_BACKOFF:-5}
FALLBACK=${BP_APT_FALLBACK_MIRROR:-http://archive.ubuntu.com/ubuntu}
FALLBACK_HOST=$(printf '%s' "$FALLBACK" | sed -E 's#^[a-z]+://##; s#/.*##')
TRIES=3
APT_OPTS=(-o Acquire::Retries=3)

log() { echo "$ME: $*" >&2; }
run() { if [ -n "$SUDO" ]; then $SUDO "$@"; else "$@"; fi; }

mode=install
pkgs=()
while [ $# -gt 0 ]; do
  case "$1" in
    --update-only) mode=update ;;
    --cache-key) mode=key ;;
    -f) [ $# -ge 2 ] || { log "-f needs a file"; exit 64; }
        while read -r p; do pkgs+=("$p"); done < <(sed -e 's/#.*//' "$2" | tr -s ' \t' '\n' | sed '/^$/d')
        shift ;;
    -h|--help) sed -n '2,/^set -uo/p' "$0" | sed '$d'; exit 0 ;;
    -*) log "unknown option $1"; exit 64 ;;
    *) pkgs+=("$1") ;;
  esac
  shift
done
sorted=$(printf '%s\n' "${pkgs[@]+"${pkgs[@]}"}" | sed '/^$/d' | sort -u | tr '\n' ' ' | sed 's/ $//')

if [ "$mode" = key ]; then
  [ -n "$sorted" ] || { log "no packages given"; exit 64; }
  sum=$( { printf '%s\n' "$sorted"; cat "$0"; } | sha256sum | cut -c1-16)
  echo "key=apt-${ImageOS:-local}-${ImageVersion:-0}-$sum"
  exit 0
fi
if [ "$mode" = install ] && [ -z "$sorted" ]; then
  log "usage: $ME [-f list.txt] package...  |  --update-only  |  --cache-key ..."; exit 64
fi

can_edit_sources() { [ "${CI:-}" = true ]; }

is_ubuntu_host() {
  [[ "$1" == mirror+file:* || "$1" =~ (^|\.)archive\.ubuntu\.com$ || "$1" == security.ubuntu.com || "$1" =~ (^|\.)ports\.ubuntu\.com$ ]]
}

# Sources named in "Failed to fetch <url> ... 403" lines of $1: a host
# (port dropped), or for the hosted runners' Ubuntu sources, the whole
# "mirror+file:/etc/apt/apt-mirrors.txt" URI.
hosts_403() {
  printf '%s\n' "$1" | grep -E 'Failed to fetch' | grep -E '(^|[^0-9])403([^0-9]|$)' \
    | sed -nE -e 's#.*Failed to fetch (mirror\+file:[^ ]+)/(dists|pool)/.*#\1#p; t' \
              -e 's#.*Failed to fetch [a-z+]+://([^/ :]+).*#\1#p' | sort -u
}

source_files() { ls -1 "$ETC"/sources.list "$ETC"/sources.list.d/*.list "$ETC"/sources.list.d/*.sources 2>/dev/null; }

disable_source() { # host
  local h=$1 f
  if ! can_edit_sources; then log "403 from $h (not on CI: sources left alone)"; return; fi
  while read -r f; do
    grep -qF "$h" "$f" || continue
    if [ "$(basename "$f")" = sources.list ]; then
      run sed -i "\\#$h#s/^/# bp-disabled (403): /" "$f"
    else
      run mv "$f" "$f.bp.disabled"  # apt ignores *.disabled silently
    fi
    log "403 from $h: switched off $f for this job (we install only Ubuntu packages)"
  done < <(source_files)
}

switch_mirror() { # host
  local h=$1 f
  if [ "$h" = "$FALLBACK_HOST" ]; then return; fi
  if ! can_edit_sources; then log "403 again from $h (not on CI: sources left alone)"; return; fi
  while read -r f; do
    grep -qF "$h" "$f" || continue
    if [[ "$h" == mirror+file:* ]]; then
      # GitHub's images list their Ubuntu mirrors in a file; point at the fallback instead.
      run sed -i "s#${h//./\\.}/\\?#$FALLBACK/#g" "$f"
    else
      run sed -i -E "s#[a-z]+://${h//./\\.}/ubuntu/?#$FALLBACK/#g" "$f"
    fi
    log "403 again from $h: switched $f to the fallback mirror $FALLBACK"
  done < <(source_files)
}

seen403=""
last403=""
# React to the 403s in an apt run's output. Third-party sources go at once;
# an Ubuntu mirror is swapped for the fallback the second time it fails.
handle_403() {
  local h
  for h in $(hosts_403 "$1"); do
    last403="$last403 $h"
    if is_ubuntu_host "$h"; then
      case " $seen403 " in *" $h "*) switch_mirror "$h" ;; esac
    else
      disable_source "$h"
    fi
    seen403="$seen403 $h"
  done
}

fail() { # step
  local mirrors
  mirrors=$(printf '%s\n' $last403 | sed '/^$/d' | sort -u | tr '\n' ' ' | sed 's/ $//')
  log "FAILED: $1 after $TRIES tries."
  log "  packages: ${sorted:-(update only)}"
  log "  mirror(s) that answered 403: ${mirrors:-none (see apt output above)}; fallback mirror: $FALLBACK"
  exit 100
}

apt_update() {
  local try out rc
  for try in $(seq 1 "$TRIES"); do
    out=$(run "$APT" update -qq "${APT_OPTS[@]}" 2>&1); rc=$?
    if [ "$rc" = 0 ]; then
      [ "$try" -gt 1 ] && log "apt-get update succeeded on try $try"
      return 0
    fi
    printf '%s\n' "$out" >&2
    log "apt-get update failed (try $try of $TRIES, exit $rc)"
    handle_403 "$out"
    [ "$try" -lt "$TRIES" ] && sleep $((BACKOFF * try))
  done
  fail "apt-get update"
}

if [ "$mode" = update ]; then apt_update; exit 0; fi

# Nothing to do when every package is already installed.
missing=()
for p in $sorted; do
  [ "$("$DPKG_QUERY" -W -f='${Status}' "$p" 2>/dev/null)" = "install ok installed" ] || missing+=("$p")
done
if [ ${#missing[@]} -eq 0 ]; then log "already installed: $sorted"; exit 0; fi

# Cache hit: same package list, files present. Install offline.
shopt -s nullglob
debs=("$CACHE"/*.deb)
if [ ${#debs[@]} -gt 0 ] && [ "$(cat "$CACHE/packages.txt" 2>/dev/null)" = "$sorted" ]; then
  if run "$DPKG" -i "${debs[@]}" > /dev/null; then
    log "cache hit: installed ${#debs[@]} cached .deb files offline ($sorted)"
    exit 0
  fi
  log "cache hit but dpkg -i failed; repairing with apt, then installing from the network"
  broken=1
fi
log "cache miss: downloading $sorted"

apt_update
if [ "${broken:-0}" = 1 ]; then
  run "$APT" install -f -y -qq "${APT_OPTS[@]}" > /dev/null || fail "apt-get install -f (repair after a failed cache install)"
fi
mkdir -p "$CACHE/partial"
rm -f "$CACHE"/*.deb "$CACHE/packages.txt"
for try in $(seq 1 "$TRIES"); do
  out=$(run "$APT" install -y -qq --download-only "${APT_OPTS[@]}" -o "Dir::Cache::archives=$CACHE" "${missing[@]}" 2>&1); rc=$?
  [ "$rc" = 0 ] && break
  printf '%s\n' "$out" >&2
  log "download failed (try $try of $TRIES, exit $rc)"
  [ "$try" -eq "$TRIES" ] && fail "apt-get install (download)"
  handle_403 "$out"
  sleep $((BACKOFF * try))
  apt_update
done
run "$APT" install -y -qq "${APT_OPTS[@]}" -o "Dir::Cache::archives=$CACHE" "${missing[@]}" > /dev/null \
  || fail "apt-get install"
printf '%s' "$sorted" > "$CACHE/packages.txt"
run rm -rf "$CACHE/partial" "$CACHE/lock"
[ -n "$SUDO" ] && run chown -R "$(id -u):$(id -g)" "$CACHE"
debs=("$CACHE"/*.deb)
log "installed $sorted; cached ${#debs[@]} .deb files for the next run"
exit 0
