#!/usr/bin/env bash
# Run a command with a private virtual display: start Xvfb on a free display
# number, wait for its socket, run the command with DISPLAY set, stop Xvfb.
# Used instead of xvfb-run, which hangs inside the harness sandbox's pid
# namespace (it waits for a SIGUSR1 from Xvfb that never arrives there).
# Xvfb is tried up to 3 times (a busy runner can be slow to start it); each
# failure prints Xvfb's own last lines, so the reason reaches the gate log.
#   with-display.sh <command> [args...]
set -uo pipefail
WAIT=${BP_XVFB_WAIT:-20}   # seconds per try
TRIES=${BP_XVFB_TRIES:-3}
[ "$TRIES" -ge 1 ] 2>/dev/null || TRIES=1
XVFB=${BP_XVFB:-Xvfb}
log=$(mktemp) || { echo "with-display.sh: mktemp failed" >&2; exit 70; }
xvfb=
why="no try ran"
trap 'if [ -n "$xvfb" ]; then kill "$xvfb" 2>/dev/null; wait "$xvfb" 2>/dev/null; fi; rm -f "$log"' EXIT
n=90
for try in $(seq 1 "$TRIES"); do
  while [ -e "/tmp/.X$n-lock" ] || [ -e "/tmp/.X11-unix/X$n" ]; do
    n=$((n + 1))
    if [ "$n" -gt 300 ]; then echo "with-display.sh: no free display number" >&2; exit 70; fi
  done
  "$XVFB" ":$n" -screen 0 1280x720x24 -nolisten tcp >"$log" 2>&1 &
  xvfb=$!
  why=""
  for _ in $(seq 1 $((WAIT * 10))); do
    [ -S "/tmp/.X11-unix/X$n" ] && break
    if ! kill -0 "$xvfb" 2>/dev/null; then why="Xvfb exited"; break; fi
    sleep 0.1
  done
  if [ -S "/tmp/.X11-unix/X$n" ]; then
    DISPLAY=":$n" "$@"
    exit $?
  fi
  [ -n "$why" ] || why="Xvfb did not start in $WAIT s"
  kill "$xvfb" 2>/dev/null; wait "$xvfb" 2>/dev/null; xvfb=
  echo "with-display.sh: try $try of $TRIES on :$n: $why: $(tail -n 3 "$log" | tr '\n' ' ')" >&2
  n=$((n + 1))
done
echo "with-display.sh: no virtual display after $TRIES tries, last: $why: $(tail -n 3 "$log" | tr '\n' ' ')" >&2
exit 70
