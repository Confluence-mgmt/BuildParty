#!/usr/bin/env bash
# Install the pinned Roblox toolchain (tools/roblox/tools.lock) and print the
# folder that holds the binaries (rojo, lune, selene, stylua, luau-lsp) and
# roblox.d.luau. Reuses the cache when present; refuses a download whose
# SHA-256 differs from the lock. A trusted step with network on: check.sh
# itself never downloads when BP_ROBLOX_BIN is set.
#
#   BP_ROBLOX_CACHE  cache root (default ~/.cache/buildparty/roblox)
#   BP_ROBLOX_FETCH  test hook: a command used instead of curl (gets URL and output file)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
LOCK=$HERE/tools.lock
KEY=$(sha256sum "$LOCK" | cut -c1-16)
DIR=${BP_ROBLOX_CACHE:-$HOME/.cache/buildparty/roblox}/$KEY
BIN=$DIR/bin

fetch() {
  if [ -n "${BP_ROBLOX_FETCH:-}" ]; then "$BP_ROBLOX_FETCH" "$1" "$2"; return; fi
  curl -fsSL --retry 4 --retry-delay 3 -o "$2" "$1"
}

install_tools() {
  [ -f "$BIN/.complete" ] && return 0 # another install finished while we waited for the lock
  tmp=$(mktemp -d "$DIR/.install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  mkdir -p "$tmp/bin"
  while read -r name version sha url; do
    case "$name" in ''|'#'*) continue ;; esac
    echo "Installing $name $version" >&2
    file=$tmp/$(basename "$url")
    fetch "$url" "$file"
    got=$(sha256sum "$file" | cut -d' ' -f1)
    if [ "$got" != "$sha" ]; then
      echo "install.sh: checksum mismatch for $name $version ($url): expected $sha, got $got" >&2
      exit 1
    fi
    case "$url" in
      *.zip) unzip -q -o "$file" -d "$tmp/bin" ;;
      *) cp "$file" "$tmp/bin/$name" ;;
    esac
  done < "$LOCK"
  chmod +x "$tmp/bin/"*
  for t in rojo lune selene stylua luau-lsp; do
    [ -x "$tmp/bin/$t" ] || { echo "install.sh: $t missing after install" >&2; exit 1; }
  done
  touch "$tmp/bin/.complete"
  rm -rf "$BIN"
  mv -T "$tmp/bin" "$BIN"
}

if [ ! -f "$BIN/.complete" ]; then
  mkdir -p "$DIR"
  # One install at a time (two workers' prepare() can race on the same cache).
  exec 9> "$DIR/.lock"
  flock 9
  install_tools
  flock -u 9
fi

echo "$BIN"
