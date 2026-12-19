#!/usr/bin/env bash
# T-26c: the inside of every party-code run (decision 0026c).
#
# Runs as root of fresh mount, PID, IPC and UTS namespaces (and a network one
# for export and import), made by `unshare` in server/sandbox (run.ts, or the
# root supervisor in the image). Builds a new, nearly empty root and moves
# into it, so the run sees only:
#   - the system, read-only (/usr, /bin, /sbin, /lib*, /etc);
#   - the folders it was given (ro:<path> read-only, rw:<path> writable),
#     at the same paths as outside;
#   - a fresh /proc of its own PID namespace (the app's processes are not in it),
#     a small /dev, a private /tmp and /dev/shm.
# Nothing else exists in there: not the data volume, the SQLite file, the
# git game store, the screenshots, the app's code or its /proc.
# Then it drops to the run's own uid (with cred "uid:gid", the image's
# supervisor) or stays the namespace's root (cred "-": a user namespace, CI and
# dev), drops every capability, sets no-new-privs and execs the command.
#
# usage: jail.sh <new-root-dir> <cred> <cwd> [tmp:<abs path>] [ro:<abs path>|rw:<abs path>]... -- <cmd> [args...]
# tmp:<path> (T-26e, the harness's worker runs): that host folder is the
# run's /tmp (writable) instead of a fresh tmpfs.
# Any setup step that fails aborts the run (exit 70): never fail open.
#
# Env (T-26g, decision 0026g): start this (and unshare) with PATH and the
# run's own variables renamed BP_RUNENV_<name> only (core.ts jailEnv). Every
# step here runs as root with the fixed PATH below; the run's variables are
# applied with `env -i` as the very last step, after the uid drop, inside the
# new root. So BASH_ENV, LD_PRELOAD or PATH from a run never touch root.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
fail() { echo "jail.sh: $*" >&2; exit 70; }
run_env=()
for n in $(compgen -v BP_RUNENV_ || true); do
  run_env+=("${n#BP_RUNENV_}=${!n}")
  unset "$n"
done
[ "$#" -ge 3 ] || fail "usage: jail.sh <root> <cred> <cwd> [specs] -- cmd"
root=$1 cred=$2 cwd=$3
shift 3
specs=()
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do specs+=("$1"); shift; done
[ "$#" -gt 0 ] && shift
[ "$#" -gt 0 ] || fail "no command"
case "$root" in /*) ;; *) fail "root must be absolute" ;; esac
[ "$(id -u)" = 0 ] || fail "must run as the namespace's root"

# Flags a remount must keep (a user namespace locks them) plus nosuid,nodev.
# T-47b: every remount passes -T "$nofstab" (an empty fstab), as confine.sh does:
# otherwise mount(8) looks the mount point up in the host's /etc/fstab, and a
# runner whose fstab names / by UUID fails the read-only root ("can't find UUID").
flags_of() {
  local o keep="nosuid,nodev"
  for o in $(findmnt -rno VFS-OPTIONS -M "$1" | tr ',' ' '); do
    case "$o" in noexec|relatime|noatime|nodiratime|strictatime) keep+=",$o" ;; esac
  done
  printf '%s' "$keep"
}
bind() { # bind <ro|rw> <host path> <target>
  mount --bind -- "$2" "$3" || fail "bind $2"
  local f
  f=$(flags_of "$3")
  if [ "$1" = ro ]; then
    mount -T "$nofstab" -o "remount,bind,ro,$f" -- "$3" || fail "read-only $2"
  else
    mount -T "$nofstab" -o "remount,bind,$f" -- "$3" || fail "nosuid $2"
  fi
}

mount --make-rprivate / || fail "make-rprivate"
mkdir -p -- "$root"
mount -t tmpfs -o mode=755,nosuid,nodev,size=8m tmpfs "$root" || fail "tmpfs root"
# The empty fstab for remounts (above): on the new root's tmpfs, so it is /.bp-nofstab after pivot_root.
nofstab="$root/.bp-nofstab"
: > "$nofstab" || fail "empty fstab"

# The system, read-only. Merged-/usr links stay links.
for d in /usr /bin /sbin /lib /lib32 /lib64 /libx32 /etc; do
  if [ -L "$d" ]; then
    ln -s -- "$(readlink -- "$d")" "$root$d"
  elif [ -d "$d" ]; then
    mkdir -p -- "$root$d"
    bind ro "$d" "$root$d"
  fi
done

# A private /tmp first: folders given under /tmp are bound on top of it.
mkdir -p -- "$root/tmp"
tmp_dir=""
for s in "${specs[@]}"; do
  case "$s" in tmp:*) [ -z "$tmp_dir" ] || fail "two tmp specs"; tmp_dir=${s#tmp:} ;; esac
done
if [ -n "$tmp_dir" ]; then
  case "$tmp_dir" in *$'\n'*) fail "path with a newline" ;; /*) ;; *) fail "tmp must be absolute: $tmp_dir" ;; esac
  case "$tmp_dir" in /|/proc|/proc/*|/sys|/sys/*|/dev|/dev/*|/run|/run/*) fail "may not use $tmp_dir as /tmp" ;; esac
  [ -d "$tmp_dir" ] && [ ! -L "$tmp_dir" ] || fail "no such folder $tmp_dir"
  bind rw "$tmp_dir" "$root/tmp"
else
  mount -t tmpfs -o mode=1777,nosuid,nodev,size=512m tmpfs "$root/tmp" || fail "tmpfs /tmp"
fi

# The run's folders, shallow first (the caller sorts them), so a deeper bind
# is never hidden by a later bind of its parent.
for s in "${specs[@]}"; do
  case "$s" in tmp:*) continue ;; esac
  mode=${s%%:*}
  p=${s#*:}
  case "$mode" in ro|rw) ;; *) fail "bad spec $s" ;; esac
  case "$p" in *$'\n'*) fail "path with a newline" ;; /*) ;; *) fail "path must be absolute: $p" ;; esac
  case "$p" in /proc|/proc/*|/sys|/sys/*|/dev|/dev/*|/run|/run/*) fail "may not bind $p" ;; esac
  [ -e "$p" ] || fail "no such path $p"
  t=$root$p
  if [ -d "$p" ]; then
    mkdir -p -- "$t"
  else
    mkdir -p -- "$(dirname -- "$t")"
    [ -e "$t" ] || : > "$t"
  fi
  bind "$mode" "$p" "$t"
done

# A small /dev: null, zero, full, random, urandom, tty; shm.
mkdir -p -- "$root/dev"
mount -t tmpfs -o mode=755,nosuid,noexec,size=1m tmpfs "$root/dev" || fail "tmpfs /dev"
for n in null zero full random urandom tty; do
  [ -e "/dev/$n" ] || continue
  : > "$root/dev/$n"
  mount --bind "/dev/$n" "$root/dev/$n" || fail "bind /dev/$n"
done
ln -s /proc/self/fd "$root/dev/fd"
ln -s /proc/self/fd/0 "$root/dev/stdin"
ln -s /proc/self/fd/1 "$root/dev/stdout"
ln -s /proc/self/fd/2 "$root/dev/stderr"
mkdir -p "$root/dev/shm"
mount -t tmpfs -o mode=1777,nosuid,nodev,size=64m tmpfs "$root/dev/shm" || fail "tmpfs /dev/shm"

# A fresh /proc: only this PID namespace's processes.
mkdir -p "$root/proc"
mount -t proc -o nosuid,nodev,noexec proc "$root/proc" || fail "mount /proc"
# Kernel settings read-only (T-26e; as the harness's confine.sh did): as the namespace's root
# (userns mode) a run could otherwise write some of them, e.g. its hostname.
for p in "$root/proc/sys" "$root/proc/sysrq-trigger"; do
  [ -e "$p" ] || continue
  mount --bind "$p" "$p" && mount -T "$nofstab" -o remount,bind,ro,nosuid,nodev,noexec "$p" || fail "read-only ${p#"$root"}"
done

# PID 1 of the namespace is a small init (already unprivileged): the kernel
# ignores signals to a namespace's init that it has no handler for, so a
# command running as PID 1 would never see the app's SIGTERM. It passes
# TERM, INT and HUP on to the command and exits with its status.
init='trap "kill -TERM \$c 2>/dev/null" TERM; trap "kill -INT \$c 2>/dev/null" INT; trap "kill -HUP \$c 2>/dev/null" HUP
"$@" & c=$!
while :; do wait "$c"; s=$?; kill -0 "$c" 2>/dev/null || exit "$s"; done'
drop=(--bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs)
if [ "$cred" = - ]; then
  final=(setpriv "${drop[@]}" -- /usr/bin/env -i "${run_env[@]}" /bin/bash -c "$init" bp-init "$@")
else
  case "$cred" in *[!0-9:]*|:*|*:) fail "bad cred $cred" ;; esac
  uid=${cred%%:*}
  gid=${cred#*:}
  [ "$uid" -ge 1000 ] && [ "$gid" -ge 1000 ] || fail "refusing a system uid or gid"
  final=(setpriv --reuid="$uid" --regid="$gid" --clear-groups "${drop[@]}" -- /usr/bin/env -i "${run_env[@]}" /bin/bash -c "$init" bp-init "$@")
fi
# Inside: group-writable files (the app reads saves and writes requests in
# the run's folders) and first in line for the OOM killer.
inside='cd -- "$1" 2>/dev/null || cd /tmp; shift; umask 0002; echo 1000 > /proc/self/oom_score_adj 2>/dev/null || true; exec "$@"'

# Into the new root. pivot_root detaches the old one, so no path leads back.
# Docker's default seccomp profile refuses pivot_root (docker compose): then
# chroot. Every process in the namespace is inside the new root, holds no
# capability (no CAP_SYS_CHROOT to climb out) and no descriptor outside it.
cd "$root"
mkdir .old
if pivot_root . .old 2>/dev/null; then
  cd /
  umount -l /.old || fail "detach the old root"
  rmdir /.old
  nofstab=/.bp-nofstab
  mount -T "$nofstab" -o remount,bind,ro,nosuid,nodev / || fail "read-only root"
  exec bash -c "$inside" bp-inside "$cwd" "${final[@]}"
fi
rmdir .old
cd /
mount -T "$nofstab" -o remount,bind,ro,nosuid,nodev "$root" || fail "read-only root"
exec chroot "$root" bash -c "$inside" bp-inside "$cwd" "${final[@]}"
