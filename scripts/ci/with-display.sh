#!/usr/bin/env bash
# Run a command with a private virtual display: start Xvfb on a free display
# number, wait for its socket, run the command with DISPLAY set, stop Xvfb.
# Used instead of xvfb-run, which hangs inside the harness sandbox's pid
# namespace (it waits for a SIGUSR1 from Xvfb that never arrives there).
#   with-display.sh <command> [args...]
set -uo pipefail
n=90
while [ -e "/tmp/.X$n-lock" ] || [ -e "/tmp/.X11-unix/X$n" ]; do
  n=$((n + 1))
  if [ "$n" -gt 300 ]; then echo "with-display.sh: no free display number" >&2; exit 70; fi
done
Xvfb ":$n" -screen 0 1280x720x24 -nolisten tcp >/dev/null 2>&1 &
xvfb=$!
trap 'kill "$xvfb" 2>/dev/null; wait "$xvfb" 2>/dev/null' EXIT
for _ in $(seq 1 100); do
  [ -S "/tmp/.X11-unix/X$n" ] && break
  if ! kill -0 "$xvfb" 2>/dev/null; then echo "with-display.sh: Xvfb exited" >&2; exit 70; fi
  sleep 0.1
done
if [ ! -S "/tmp/.X11-unix/X$n" ]; then echo "with-display.sh: Xvfb did not start in 10 s" >&2; exit 70; fi
DISPLAY=":$n" "$@"
