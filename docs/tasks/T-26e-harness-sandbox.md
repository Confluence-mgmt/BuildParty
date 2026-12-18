# T-26e: lock the studio harness sandbox to its workspace (HIGH, small)

- Wave: M3 4h (alongside T-26c's second PR, T-26d, T-34) · Depends on: T-26c (PR 84) · Must merge before: T-47
- Allowed protected paths: Dockerfile, docker-compose.yml, deploy/
- Source: T-26c worker's finding during PR 84 (decision 0026c, "Not covered").

## Problem

The studio harness (T-05) runs AI worker tool processes (health checks,
Godot checks and scripts, the playtest gate) with a timeout, CPU and memory
caps and no network, but every file the app user can read stays readable:
the /data volume, the SQLite DB, the per-game git store, other parties'
games and screenshots, app source and config, `/proc/<app pid>/environ`,
env files. Once T-47 turns real workers on inside parties, that has to close.

## Files owned

- `server/harness/src/sandbox.ts` (the spawn wrapper) and its tests
- the harness isolation tests (`server/harness/tests/sandbox-jail.test.ts`,
  `server/harness/tests/godot/worker-jail.test.ts`, `server/harness/tests/isolation-cli.test.ts`)
- one new run kind in `server/sandbox` (`worker`, plus the host folder used
  as the run's `/tmp`); no other change to T-26c's launcher
- small additive lines in Dockerfile / docker-compose.yml / deploy/
- `docs/decisions/0026e-harness-sandbox.md`, `docs/features/harness-sandbox.md`

Not touched: the party-to-harness wiring (T-47), the rest of server/harness and
server/engines (T-34).

## Do

1. Worker tool processes run through T-26c's launcher as kind `worker`: own
   uid (image) or user namespace (CI, dev), new PID, mount, IPC, UTS and
   network namespaces, a nearly empty root, caps, the watchdog.
2. Mounts: only the run's workspace and output folders (read-write), a
   read-only toolchain (Godot and its templates, `scripts/ci`, the Genex
   check script) and a private /tmp. Nothing else.
3. Env: empty plus an allowlist; secret-looking names refused.
4. Network: none for confined runs.
5. Copy in, copy out: workspace copies as before; links and special files
   the run leaves are swept before the harness reads the folders.
6. No namespaces: real workers (`BP_WORKERS=real`, or any live harness run
   in production) refuse to start and say why. Fake mode still runs.

## Acceptance checks (tests)

From a worker tool process, each fails or comes back empty: `/proc/<app
pid>/environ` and cmdline, finding the app in `/proc`; the SQLite file,
listing /data, another party's game repo or screenshots; the app source tree
and any `.env`; a key or token in env; writing outside the workspace;
connecting to a host or local port. A normal worker task (edit a GDScript
file, parse check, demo) still passes; a fork bomb and a memory hog are
killed; with namespaces off, real mode refuses to start.

## Out of scope

- Party wiring of real workers (T-47).
- Network allowlist inside the jail (no current user; confined runs get none).
