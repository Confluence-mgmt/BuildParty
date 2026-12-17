#!/usr/bin/env bash
# Runs inside `unshare -r -m -n -p -u -i --fork --mount-proc` (own user, mount,
# network, pid, hostname and IPC namespaces, fresh /proc).
# usage: confine.sh <private-tmp> <writable-dir>... -- <cmd> [args...]
#
# 1. Every mount becomes read-only except the writable dirs (and a private
#    /tmp and /dev/shm). /sys is read-only; /proc/sys and /proc/sysrq-trigger
#    are read-only; /dev is a fresh tmpfs with only null, zero, full, random,
#    urandom and tty.
# 2. The command runs with every capability dropped and no-new-privs, so it
#    cannot remount, unmount or mount anything to undo step 1.
# Any setup step that fails aborts the run (exit 70): never fail open.
# All changes live and die with these namespaces; the host is not touched.
set -euo pipefail
fail() { echo "confine.sh: $*" >&2; exit 70; }
priv_tmp=$1
shift
writable=()
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do writable+=("$(realpath -m "$1")"); shift; done
[ "$#" -gt 0 ] && shift
[ "$#" -gt 0 ] || { echo "confine.sh: no command" >&2; exit 64; }

priv_tmp=$(realpath -m "$priv_tmp")
target_of() { case "$1" in /tmp/*) echo "$priv_tmp${1#/tmp}" ;; *) echo "$1" ;; esac; }
# Make every mount point we need while the file systems are still writable.
stage=$priv_tmp/.bp-dev
mkdir -p "$priv_tmp" "$stage"
for w in "${writable[@]}"; do mkdir -p "$w" "$(target_of "$w")"; done

mount --make-rprivate / || fail "make-rprivate"

# Fresh /dev: keep the host /dev reachable at $stage only while we copy the few
# nodes a game needs, then drop it.
mount --rbind /dev "$stage" || fail "stage /dev"
mount -t tmpfs -o mode=755,nosuid,noexec,size=1m tmpfs /dev || fail "tmpfs /dev"
for n in null zero full random urandom tty; do
  touch "/dev/$n"
  mount --bind "$stage/$n" "/dev/$n" || fail "bind /dev/$n"
done
mkdir /dev/shm /dev/pts
ln -s /proc/self/fd /dev/fd
ln -s /proc/self/fd/0 /dev/stdin
ln -s /proc/self/fd/1 /dev/stdout
ln -s /proc/self/fd/2 /dev/stderr
umount -l "$stage" || fail "drop staged /dev"
mount -t tmpfs -o nosuid,nodev,size=256m tmpfs /dev/shm || fail "tmpfs /dev/shm"

# Read-only every mount except /proc (fresh, ours) and the new /dev.
while read -r _ _ _ _ mp opts _; do
  mp=$(printf '%b' "$mp")
  case "$mp" in /proc|/proc/*|/dev|/dev/*) continue ;; esac
  case ",$opts," in *,ro,*) continue ;; esac
  keep=""
  for o in ${opts//,/ }; do
    case "$o" in nosuid|nodev|noexec|relatime|noatime|nodiratime|strictatime) keep+=",$o" ;; esac
  done
  mount -o "remount,bind,ro$keep" "$mp" 2>/dev/null || fail "read-only $mp"
done < /proc/self/mountinfo
for p in /proc/sys /proc/sysrq-trigger; do
  [ -e "$p" ] || continue
  mount --bind "$p" "$p" && mount -o remount,bind,ro "$p" || fail "read-only $p"
done

# Writable dirs: bind each real dir again and make that bind writable. Dirs
# under /tmp are bound into the private tmp at the same path, because the
# private tmp replaces /tmp below.
for w in "${writable[@]}"; do
  target=$(target_of "$w")
  mount --bind "$w" "$target" || fail "bind $w"
  mount -o remount,bind,rw "$target" || fail "writable $w"
done
mount --rbind "$priv_tmp" /tmp || fail "private /tmp"
mount -o remount,bind,rw /tmp || fail "writable /tmp"

exec setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs -- "$@"
