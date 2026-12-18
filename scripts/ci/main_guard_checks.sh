#!/usr/bin/env bash
# T-15i main-guard fast checks (docs/features/ci.md "Main guard and priority"):
# the cheap part of ci that catches most red mains in a few minutes, run on
# every push to main. Every check runs even after one fails; the output goes
# to $1 (default build/main-guard.log) for the "main is red" issue.
set -uo pipefail
out=${1:-build/main-guard.log}
mkdir -p "$(dirname "$out")"
: > "$out"
rc=0
for cmd in "make docs-check" "make lint" "scripts/ci/test_shard.py py"; do
  echo "::group::$cmd"
  echo "== $cmd" >> "$out"
  if ! $cmd 2>&1 | tee -a "$out"; then
    echo "== FAILED: $cmd" | tee -a "$out"
    rc=1
  fi
  echo "::endgroup::"
done
exit $rc
