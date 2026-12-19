# 0026c: party game code runs in its own uid and namespaces

- Status: accepted (T-26c, Dec 17 2026)
- Context: decision 0026b "Not covered" (HIGH), spot-check of PRs 65 and 66 (finding 4)

## Problem

After T-26b no party game process gets the app's secrets in its
environment, but game servers and editor runs (imports, exports, the merge
queue's parse check) still ran as the app's own OS user next to it. A party
game's script can run `OS.execute("sh", ...)`, so it could read
`/proc/<party server pid>/environ` (every key), the SQLite file (the ticket
key, every token hash), the git game store and the call-out screenshots.

## Decision

1. **One launcher.** `runGodot(kind, cmd, args, opts)` in `server/sandbox`
   (kind `server`, `export` or `import`) starts every run of party code. It
   returns a ChildProcess-like object, so each spawn site changed by one call.
   The spawn lint (`server/gamehost/tests/godot-spawn-lint.ts`) fails on any
   Godot spawn outside `server/sandbox/src`, whatever its env.
2. **The jail** (`server/sandbox/src/jail.sh`), inside `unshare` (new mount,
   PID, IPC, UTS namespaces; a network namespace with nothing in it for export
   and import): a fresh tmpfs root with the system read-only (`/usr`, `/bin`,
   `/sbin`, `/lib*`, `/etc`), the command's own folder read-only, the run's
   folders at their real paths, a private `/tmp` and `/dev/shm`, a small
   `/dev` and a fresh `/proc` of its own PID namespace; `pivot_root` into it
   and the old root detached (Docker's default seccomp profile refuses
   `pivot_root` even with SYS_ADMIN, so there jail.sh falls back to `chroot`
   into the same read-only root: the old root is then unreachable from the
   run, which has no capability left to escape a chroot). Nothing else exists in there: not the data
   volume, the database, the store, the screenshots, the app's code or its
   processes. Then every capability is dropped and no-new-privs is set. PID 1
   is a tiny bash init that passes TERM, INT and HUP on to the command (the
   kernel ignores unhandled signals to a namespace's init, so a game server
   as PID 1 would never see the app's SIGTERM).
3. **Which folders**, worked out from Godot's own arguments: `--path` (writable
   for export and import, which write `.godot/`; read-only for a game server),
   an export's output folder (writable), other absolute paths in the
   arguments (read-only; a file binds only that file), the env's HOME, XDG_*
   and TMPDIR (writable, from godotEnv), the export templates (read-only),
   plus `opts.write` (a world's user:// folder and its save folder) and
   `opts.read`. A bind inside another is dropped unless it makes a read-only
   folder writable (a single-file bind would go stale when the app replaces
   the file by rename). Hot reload adds the party's own folders through
   `ReloadHook.dirs()`: its patch packs and `patches.json` read-only, its
   restart-snapshot folder writable; other parties' stay hidden. Tests may
   add folders with `BP_SANDBOX_TEST_BINDS` (ignored in production).
4. **The uid.** In the image a root supervisor (`server/sandbox/src/supervisor.ts`,
   started by `deploy/entrypoint.sh` before the app drops to `node`) runs
   each run as its own uid, 61001 and up, group `bpgame` (61000). One uid per
   run, so RLIMIT_NPROC is per run and runs cannot signal or read each other.
   The app keeps no capability and asks over a Unix socket that only root and
   the app's group can reach; the supervisor allows only Godot
   (`BP_SANDBOX_COMMANDS`), only folders under its roots (`/data`,
   `/app/worlds`, `/tmp`, the Godot install), hands writable folders to the
   run (owner the run's uid, group the app's, setgid) and back afterwards, and
   kills every run of a connection that closes. Outside the image (CI, dev)
   the same jail runs as the app's uid inside a user namespace ("userns"
   mode): the PID and mount namespaces still hide the app's processes and
   files. With neither, runs go unisolated with a warning, except in
   production, where `runGodot` refuses (`BP_SANDBOX=off` forces it off).
5. **Caps.** rlimits (`nproc`, `fsize`, `data` at twice the memory cap,
   `core=0`, CPU seconds for editor runs), a niceness for game servers, OOM
   score 1000, a wall-clock timeout per kind (export 10 min, import 5 min,
   server none), and one watchdog for every run that walks /proc by process
   tree (everything under `unshare --fork`'s one child, the namespace init:
   orphans are reparented to it and cannot leave; namespace links are not
   used because root in Docker has no CAP_SYS_PTRACE to read another uid's):
   more than 16 processes (a fork bomb) or more than the memory cap
   in total RSS (server 768 MB, export 1.5 GB, import 1 GB) kills the whole
   namespace at once.
6. **File flow.** A run sees only what it is given; the store and the app's
   data never get a path in. After a run the launcher (or the supervisor)
   removes every symlink, FIFO, socket and device the run left in its
   writable folders, before the app reads or serves them (a link from an
   export to the database would otherwise be served by `/play`).

7. **World tickets (item 4).** World tickets are signed with the party
   server's RSA-2048 key (PKCS#1 v1.5, SHA-256, kept in SQLite
   `server_secrets` as `world-rsa`; `server/auth/src/ticket.ts`). The game
   host gives every world the public key only (`BP_WORLD_KEY`, base64url of
   the PEM), and Godot's Net checks it with `Crypto.verify`. Game code can
   check a seat but never make one, even for its own party (T-26b's per-party
   HMAC key let it). One key for all parties: the world's `--party` check
   refuses another party's ticket. A world ticket lives at most two minutes
   (issue cuts it to that); one claiming more than two minutes plus 60 s of
   slack is refused as `too-long` by the app and by the world (tests may raise
   the world's limit with the host-only `BP_WORLD_TICKET_MAX_S`). A ticket
   made from the host token seats the host member only (`playTicket`).
   Godot 4 has no Ed25519, so RSA it is. Build tickets and signed links stay
   HMAC (only the app checks those).

## Why this way

- **Root supervisor, not user namespaces mapping to bpgame.** Mapping a
  second uid into a user namespace needs `newuidmap` (setuid), which
  `no-new-privileges` blocks and the brief rules out. Unprivileged user
  namespaces alone keep the app's uid, so the kernel's permission checks
  would still let a run open the app's files if a path leaked in.
- **Fly Machines** are Firecracker VMs whose entrypoint runs as root with
  every capability: nothing to set in `deploy/fly.toml`.
- **docker compose** needs `cap_add: SYS_ADMIN` (mount and PID namespaces as
  the container's root) and `apparmor=unconfined` (docker-default forbids
  mount). Only the supervisor holds the capability; the app drops it with
  `setpriv --bounding-set=-all --no-new-privs`.
- **rlimits and a watchdog, not cgroups:** the cgroup version and delegation
  differ between Fly, compose and CI runners; the watchdog works on all.

## Tests

- `make sandbox-test`: real Godot, from inside an import, a web export and a
  game server, `tests/fixtures/probe/probe.gd` tries `/proc/<app>/environ`
  and `cmdline`, lists /proc, opens the database, the data folder, the store
  and the screenshots, writes outside its folders and (import, export) dials
  out. Everything fails or comes back empty. A left link and FIFO are swept; a
  fork bomb and a memory hog are killed while the app carries on.
- `deploy/isolation-check.sh` (CI `image` job): the same tests in the compose
  stack through the supervisor, plus the run's uid, plus a probe of the real
  party server's /proc entries and database.

## Not covered (follow-ups)

- The game server keeps the host network (it serves players), bound to
  127.0.0.1; it can still reach the app's own port (T-24e limits loopback).
- The harness's ProcessSandbox (studio gates, playtests) confines writes but
  leaves the file system readable: a worker's game code there can read the
  data volume when the studio runs inside the app. Proposed: T-26e, run its
  Godot through `runGodot`.
- Same-party ticket minting: done in the second T-26c PR (item 7 above).
