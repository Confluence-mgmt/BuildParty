#!/usr/bin/env bash
# Runs inside `unshare -rmn` (own user, mount and network namespaces).
# usage: confine.sh <private-tmp> <writable-dir>... -- <cmd> [args...]
# Makes every mount read-only except the writable dirs; gives the command a
# private /tmp and /dev/shm. Nothing here touches the host's mounts: all
# changes live and die with this namespace.
set -euo pipefail
priv_tmp=$1
shift
writable=()
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do writable+=("$(realpath -m "$1")"); shift; done
[ "$#" -gt 0 ] && shift
[ "$#" -gt 0 ] || { echo "confine.sh: no command" >&2; exit 64; }

priv_tmp=$(realpath -m "$priv_tmp")
target_of() { case "$1" in /tmp/*) echo "$priv_tmp${1#/tmp}" ;; *) echo "$1" ;; esac; }
# Make every mount point we need while the file systems are still writable.
mkdir -p "$priv_tmp"
for w in "${writable[@]}"; do mkdir -p "$w" "$(target_of "$w")"; done

mount --make-rprivate /
# Read-only every mount except the kernel filesystems (proc, sys, dev).
while read -r _ _ _ _ mp opts _; do
  mp=$(printf '%b' "${mp//\\0/\\0}")
  case "$mp" in /proc|/proc/*|/sys|/sys/*|/dev|/dev/*) continue ;; esac
  keep=""
  for o in ${opts//,/ }; do
    case "$o" in nosuid|nodev|noexec|relatime|noatime|nodiratime|strictatime) keep+=",$o" ;; esac
  done
  mount -o "remount,bind,ro$keep" "$mp" 2>/dev/null || true
done < /proc/self/mountinfo

# Writable dirs: bind each real dir again and make that bind writable. Dirs
# under /tmp are bound into the private tmp at the same path, because the
# private tmp replaces /tmp below.
for w in "${writable[@]}"; do
  target=$(target_of "$w")
  mount --bind "$w" "$target"
  mount -o remount,bind,rw "$target"
done
mount --rbind "$priv_tmp" /tmp
mount -o remount,bind,rw /tmp
mount -t tmpfs -o size=256m tmpfs /dev/shm 2>/dev/null || true
exec "$@"
