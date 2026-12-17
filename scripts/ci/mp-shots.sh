#!/usr/bin/env bash
# Print the multiplayer check's screenshots as base64 in folded log groups, for
# reviewers and agents without artifact access (T-18, like the screenshot job).
#   mp-shots.sh build/ci/mp-smoke
set -euo pipefail
out=${1:?usage: mp-shots.sh build/ci/<game>}
for shot in mp/client1/screenshot.png mp/client2/screenshot.png web-check/desktop.png web-check/phone.png; do
  if [ -f "$out/$shot" ]; then
    echo "::group::$shot base64"
    base64 -w0 "$out/$shot"
    echo
    echo "::endgroup::"
  fi
done
