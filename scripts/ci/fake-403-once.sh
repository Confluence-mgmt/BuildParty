#!/usr/bin/env bash
# THROWAWAY (T-15c proof, reverted): the first apt-get update answers a fake 403.
m=/tmp/bp-fake-403-done
if [[ " $* " == *" update "* ]] && [ ! -e "$m" ]; then
  touch "$m"
  echo "E: Failed to fetch http://azure.archive.ubuntu.com/ubuntu/dists/resolute/InRelease  403  Forbidden [IP: 192.0.2.1 80]" >&2
  exit 100
fi
exec apt-get "$@"
