# Harness sandbox (worker tool processes)

## What it does

Everything a studio worker attempt makes run (the health check, Genex's
whole-project load, the playtest gate's Godot runs, and later the worker's
own tools from T-54b) runs in a box that holds only:

- the worker's copy of the game (read-write);
- the attempt's output folder (read-write: logs, builds, screenshots);
- the toolchain, read-only: `scripts/ci`, the Genex check script, the Godot
  binary's own folder and its export templates;
- the system (`/usr`, `/bin`, `/lib*`, `/etc`) read-only, a private `/tmp`,
  its own `/proc` and a small `/dev`.

From inside, there is no `/data`, no SQLite file, no game store, no other
party's games or screenshots, no app source, no home folder, no env files,
no app process in `/proc`, no key or token in the environment and no
network. A fork bomb or a memory hog is killed while the harness carries on.
Where this box cannot be built, real workers refuse to start.

## How it works

- `runSandboxed(cmd, args, opts)` in `server/harness/src/sandbox.ts`: a run
  with `opts.filesystem` goes to `runJailed` (`server/harness/src/jail.ts`,
  kept apart so the Godot spawn lint never sees the fallback spawn next to
  the launcher), which calls T-26c's launcher
  `runGodot("worker", ...)` (`server/sandbox/src/run.ts`) with the folders
  above (`filesystem.writable`, `filesystem.readOnly` plus `toolchain()`,
  `filesystem.tmpDir` as `/tmp`).
- Kind `worker` never works folders out of its arguments or env, always gets
  an empty network namespace, and has its own caps (`DEFAULT_LIMITS.worker`:
  64 processes, 10 min, plus the caller's CPU, memory and timeout).
- Isolation mode, from the launcher: `uid` in the image (the root
  supervisor runs it as uid 61001+, group `bpgame`; kind `worker` may run
  bash and python3 and read `BP_SANDBOX_TOOL_ROOTS`), `userns` on CI and dev.
- Env: empty plus `PATH`, `HOME` (a name: the host home is not mounted),
  `USER`, `LOGNAME`, `LANG`, `LC_*`, `TERM`, `TZ`, `DISPLAY`, plus the
  caller's variables; a secret-looking name throws.
- After the run, links, FIFOs, sockets and devices it left in its writable
  folders are removed before the harness reads them (no link name is kept
  for worker runs; folders it made unreadable are opened first).
- The image installs `libfontconfig1`: Godot prints an ERROR on every import
  without it, which fails the build check.
- `workerIsolation()` reports whether the box can be built and why not;
  `harness run` with real models exits 3 when not (also with
  `--allow-unisolated` under `BP_WORKERS=real` or `NODE_ENV=production`).
  `--fake` runs need nothing.
- Since T-26g ([0026g](../decisions/0026g-sandbox-env-network.md)),
  `runSandboxed` itself throws for a filesystem run it cannot jail whenever
  `realWorkers()` is true, so the gates and e2e CLIs' `--allow-unisolated`
  and T-47's party wiring cannot bypass the refusal. The env a worker run
  gets is applied only after the jail's uid drop, and `BASH_ENV`, `LD_*`,
  `ENV`, `GCONV_PATH` and other shell or loader hooks are refused.
- Without isolation and without `requireIsolation` (dev only, never with real workers), it falls back
  to `confine.sh` (read-only mounts) or no confinement, with a WARNING line
  in the run log. Every run's log line says `isolation=uid|userns|readonly|none`.

Decision: [0026e](../decisions/0026e-harness-sandbox.md). Builds on
[game isolation](game-isolation.md) and the [harness](harness.md).

## How to test it

- `make harness-test` runs `tests/sandbox-jail.test.ts` (a probe inside a
  worker run tries the app's environ and cmdline, its process in `/proc`,
  the SQLite file, `/data`, another party's repo and screenshots, an `.env`,
  the app source, every env name, writes outside the workspace, a local port
  and two outside hosts; links swept; process and memory caps; timeout),
  `tests/isolation-cli.test.ts` (no isolation: real mode refuses, fake runs),
  the older `tests/sandbox.test.ts` (now through the jail) and, with Godot,
  `tests/godot/worker-jail.test.ts` (a GDScript edit passes the build check
  and a headless run inside the jail; a broken edit fails).
- `make sandbox-test` runs `server/sandbox/tests/worker-plan.test.ts` (which
  folders a worker run gets, no network, `/tmp` folder, refusals).
- `make gates-test` (with Godot): the playtest gate's demos run in the jail.
- `deploy/isolation-check.sh` (CI `image` job): the same probe and Godot
  check through the supervisor, with the run's own uid.

## Limits

- No network allowlist inside the box: worker tool processes get none. A
  future tool that needs a host must fetch it in the harness, outside.
- In the image, worker copies and `--out` must live under the supervisor's
  allowed roots (`/tmp`, `/data`, ...), not `/app/build`.
- In `userns` mode (CI, dev) the run shares the harness's uid, so a fast
  fork bomb counts against that uid's process limit until the watchdog
  kills it (about 250 ms).
- `/etc` is visible read-only (as for game runs).

## Borrowed from

- bubblewrap's model, as used by Flatpak: a new mount namespace with a tmpfs
  root, only listed binds, `--unshare-all`, no-new-privs
  (<https://github.com/containers/bubblewrap>).
- Anthropic's sandbox-runtime, the Claude Code sandbox on Linux: filesystem
  allowlist plus network isolation via bubblewrap, model calls outside the box
  (<https://github.com/anthropic-experimental/sandbox-runtime>).
- Genex Loop's ProcessSandbox (vendor/genex, MIT): every tool process of a
  worker through one wrapper with caps and a minimal env.
- T-26c's own jail and supervisor ([0026c](../decisions/0026c-game-isolation.md)),
  reused directly as kind `worker`; T-26b's secret-name pattern for the env.
