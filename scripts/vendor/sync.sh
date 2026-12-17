#!/usr/bin/env bash
# Re-fetch or verify borrowed code in vendor/ at its pinned commit.
#   scripts/vendor/sync.sh list
#   scripts/vendor/sync.sh fetch <source|all>   (needs a task that allows vendor/)
#   scripts/vendor/sync.sh check [--upstream]   (byte-identical to the pinned upstream commit)
# Pins live in vendor/sources.json; see docs/decisions/0004-vendoring.md.
set -euo pipefail
exec python3 "$(dirname "$0")/sync.py" "$@"
