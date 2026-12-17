#!/usr/bin/env bash
# Runs inside `unshare -r -m -n -p -u -i --fork --mount-proc` (own user, mount,
# network, pid, hostname and IPC namespaces, fresh /proc).
# usage: confine.sh <private-tmp> <writable-dir>... -- <cmd> [args...]
#
# 1. Every mount becomes read-only except the writable dirs (and a private
#    /tmp and /dev/shm). /sys is read-only; /proc/sys and /proc/sysrq-trigger
#    are read-only; /dev is a fresh tmpfs with only null, zero, full, random,
#    urandom and tty.
#    Host Unix sockets are cut off: /run (and /var/run) become an empty tmpfs
#    and every other socket file gets /dev/null bound over it.
# 2. The command runs with every capability dropped and no-new-privs, so it
#    cannot remount, unmount or mount anything to undo step 1.
# Any setup step that fails aborts the run (exit 70): never fail open.
# All changes live and die with these namespaces; the host is not touched.
set -euo pipefail
fail() { echo "confine.sh: $*" >&2; exit 70; }
priv_tmp=$1
shift
writable=()
# Each writable dir must resolve to one absolute path with no newline (a
# newline would let one argument act as two binds). The "x" keeps $(...)
# from silently dropping a trailing newline before the check sees it.
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
  case "$1" in *$'\n'*) fail "writable path with a newline" ;; esac
  case "$1" in /*) ;; *) fail "writable path must be absolute: $1" ;; esac
  p=$(realpath -m -- "$1"; echo x); p=${p%x}; p=${p%$'\n'}
  case "$p" in /*) ;; *) fail "writable path is not absolute after resolving" ;; esac
  case "$p" in *$'\n'*) fail "writable path resolves to a name with a newline" ;; esac
  writable+=("$p"); shift
done
[ "$#" -gt 0 ] && shift
[ "$#" -gt 0 ] || { echo "confine.sh: no command" >&2; exit 64; }

priv_tmp=$(realpath -m -- "$priv_tmp")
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

# Host Unix sockets (docker.sock, D-Bus, systemd) are reachable by path even on
# a read-only mount. Hide /run, then cover every other socket file.
for r in /run /var/run; do
  [ -d "$r" ] && [ ! -L "$r" ] || continue
  mount -t tmpfs -o ro,mode=755,nosuid,nodev,noexec,size=1m tmpfs "$r" || fail "tmpfs $r"
done
# The scan sees only folders this user can list; unreadable ones are logged
# (see 0004, "Host Unix sockets"). Big read-only system trees and /tmp (made
# private below) are skipped; the scan is capped at 60 s and fails closed.
scan_err=$priv_tmp/.bp-socket-scan.err
scan_out=$priv_tmp/.bp-socket-scan.out
set +e
timeout 60 find / \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /var/run -o -path /tmp \
  -o -path "$priv_tmp" -o -path /usr -o -path /boot -o -path /snap \) -prune -o -type s -print0 >"$scan_out" 2>"$scan_err"
code=$?
set -e
# find exits 1 on unreadable folders (logged below); a timeout (124) or any
# other failure means sockets may be left uncovered: fail closed.
[ "$code" -le 1 ] || fail "socket scan failed or timed out (exit $code)"
while IFS= read -r -d '' sock; do
  mount --bind /dev/null "$sock" || fail "cover socket $sock"
done < "$scan_out"
rm -f "$scan_out"
if [ -s "$scan_err" ]; then
  echo "confine.sh: socket scan could not list $(wc -l < "$scan_err") path(s); sockets there stay reachable:" >&2
  head -n 20 "$scan_err" >&2
fi
rm -f "$scan_err"

# Read-only every mount except /proc (fresh, ours) and the new /dev.
# Every remount passes -T with an empty fstab: otherwise mount(8) looks the mount point
# up in /etc/fstab, and an entry like `UUID=... /` cannot be resolved here
# because /dev is our own tmpfs (no /dev/disk/by-uuid). That failed every
# sandboxed run on GitHub's runners ("mount: /: can't find UUID=...").
nofstab=/dev/.bp-empty-fstab  # on our /dev tmpfs: still there after /tmp is swapped
: >"$nofstab"
while read -r _ _ _ _ mp opts _; do
  mp=$(printf '%b' "$mp")
  # /proc is fresh and ours, /dev is the new tmpfs, /run is an empty read-only
  # tmpfs that hides the host mounts below it.
  case "$mp" in /proc|/proc/*|/dev|/dev/*|/run|/run/*|/var/run|/var/run/*) continue ;; esac
  case ",$opts," in *,ro,*) continue ;; esac
  keep=""
  for o in ${opts//,/ }; do
    case "$o" in nosuid|nodev|noexec|relatime|noatime|nodiratime|strictatime) keep+=",$o" ;; esac
  done
  # Retry with every per-mount flag the mount had (minus rw): a flag the
  # kernel locked in our user namespace must be kept on remount.
  rest=$(printf '%s' "$opts" | sed -e 's/\(^\|,\)rw\(,\|$\)/\1/' -e 's/,$//')
  err=$(mount -T "$nofstab" -o "remount,bind,ro$keep" "$mp" 2>&1) ||
    err2=$(mount -T "$nofstab" -o "remount,bind,ro${rest:+,$rest}" "$mp" 2>&1) ||
    fail "read-only $mp (${err//$'\n'/ }; retry: ${err2//$'\n'/ }; mount flags: $opts)"
done < /proc/self/mountinfo
for p in /proc/sys /proc/sysrq-trigger; do
  [ -e "$p" ] || continue
  mount --bind "$p" "$p" && mount -T "$nofstab" -o remount,bind,ro "$p" || fail "read-only $p"
done

# Writable dirs: bind each real dir again and make that bind writable. Dirs
# under /tmp are bound into the private tmp at the same path, because the
# private tmp replaces /tmp below. Bind shallow targets first: a later
# (non-recursive) bind of a parent would hide a bind made inside it, e.g. a
# /tmp worker copy bound under <outDir>/tmp, then outDir itself bound again,
# left the copy looking empty (every task gate on GitHub runners).
mapfile -d '' -t ordered < <(for w in "${writable[@]}"; do t=$(target_of "$w"); printf '%s\t%s\0' "$(tr -cd / <<<"$t" | wc -c)" "$w"; done | sort -z -n -s -k1,1 | cut -z -f2-)
[ "${#ordered[@]}" -eq "${#writable[@]}" ] || fail "order writable dirs"
for w in "${ordered[@]}"; do
  target=$(target_of "$w")
  mount --bind "$w" "$target" || fail "bind $w"
  mount -T "$nofstab" -o remount,bind,rw "$target" || fail "writable $w"
done
mount --rbind "$priv_tmp" /tmp || fail "private /tmp"
mount -T "$nofstab" -o remount,bind,rw /tmp || fail "writable /tmp"

exec setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs -- "$@"
