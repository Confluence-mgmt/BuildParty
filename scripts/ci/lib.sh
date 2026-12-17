# Shared helpers for scripts/ci/*.sh. Source it; do not run it.
# Sets: HERE (this folder), ROOT (repo root), GAME (absolute game folder),
# NAME (game folder name), OUT (absolute output folder for logs and builds).

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)

bp_game() {
  if [ $# -lt 1 ] || [ ! -f "$1/project.godot" ]; then
    echo "usage: $0 games/<name>   (folder with a project.godot)" >&2
    exit 64
  fi
  GAME=$(cd "$1" && pwd)
  NAME=$(basename "$GAME")
  OUT=${BP_CI_OUT:-$ROOT/build/ci}/$NAME
  mkdir -p "$OUT"
}

bp_godot() {
  if [ -z "${GODOT:-}" ]; then
    GODOT=$("$HERE/install-godot.sh")
  fi
  export GODOT
}

# Run the import once per checkout so every step sees the class and resource caches.
bp_ensure_imported() {
  if [ ! -d "$GAME/.godot/imported" ] || [ ! -f "$GAME/.godot/global_script_class_cache.cfg" ]; then
    "$HERE/import.sh" "$GAME"
  fi
}

# Godot's shutdown leak report, exactly as Godot prints it on its own line
# ("ERROR: 1 resources still in use at exit (run with --verbose ...)"), comes
# after the game has quit and says nothing about whether it ran; unmodified
# Summer kits print it. Anchored after grep -n's "N:" so an error that merely
# quotes the phrase still fails.
BP_EXIT_LEAK='^[0-9]+:ERROR: [0-9]+ resources still in use at exit( \(run with --verbose for details\)\.)?$'

# Fail if a Godot log shows an engine or script error (the exit leak report aside).
bp_fail_on_errors() {
  local hits
  hits=$(grep -nE '(^|[[:space:]])(ERROR|SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|Parse Error):' "$1" | grep -vE "$BP_EXIT_LEAK" || true)
  if [ -n "$hits" ]; then
    printf '%s\n' "$hits"
    echo "FAIL: errors in $1 (lines above)" >&2
    return 1
  fi
}

# Check a download against its pin in scripts/ci/checksums.sha256 (or
# $BP_CHECKSUMS). Fails when the name has no pin or the digest differs.
bp_verify_sha256() {
  local file=$1 name=$2 sums=${BP_CHECKSUMS:-$HERE/checksums.sha256} want got
  want=$(awk -v n="$name" '$0 !~ /^#/ && $2 == n { print $1 }' "$sums")
  if [ -z "$want" ]; then
    echo "FAIL: no pinned SHA-256 for $name in $sums" >&2
    return 1
  fi
  got=$(sha256sum "$file" | cut -d' ' -f1)
  if [ "$got" != "$want" ]; then
    echo "FAIL: checksum mismatch for $name: expected $want, got $got" >&2
    return 1
  fi
  echo "SHA-256 ok: $name $got" >&2
}
