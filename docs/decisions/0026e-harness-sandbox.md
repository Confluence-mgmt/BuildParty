# 0026e: the studio harness's worker tool processes see only their workspace

- Status: accepted (T-26e, Dec 17 2026) · Depends on: 0026c (T-26c), 0004 (T-05 harness)
- Must hold before: T-47 (real workers inside parties)

## Context

The studio harness (T-05) runs every process a worker attempt triggers
(the health check `scripts/ci/check.sh`, Genex's whole-project load, the
playtest gate's Godot runs, and later T-54b's worker tools) through
`runSandboxed` in `server/harness/src/sandbox.ts`. Until now that meant a
timeout, rlimits, no network and `confine.sh`: every mount read-only, but
still *visible*. A worker's game code running in a check could read `/data`
(the SQLite file with ticket keys, every party's game store and
screenshots), the app source, env files and `/proc/<app pid>/environ`, as
the app's own uid. With T-47, text from any friend steers that code.

## Decision

1. **Reuse T-26c's launcher, as a new kind.** A run with a filesystem policy
   goes through `runGodot("worker", ...)` (`server/sandbox`). Same layers as
   game code: in the image, the root supervisor runs it as its own uid
   (61001+, group `bpgame`); in CI and dev, a user namespace. New PID, mount,
   IPC, UTS and network namespaces; a tmpfs root via `jail.sh`; every
   capability dropped, no-new-privs; rlimits; the watchdog (64 processes,
   memory cap from the caller); links and special files swept from every
   writable folder afterwards.
2. **Mounts by allowlist, named by the harness only.** Unlike the other kinds,
   `worker` never works folders out from its arguments or env (a worker can
   steer those). It gets: the system read-only (`/usr`, `/bin`, `/lib*`,
   `/etc`); the toolchain read-only (`scripts/ci`, the Genex check script's
   folder, the Godot binary's own folder (never a parent) and its export
   templates, from `toolchain()`);
   the workspace copy and the attempt's output folder read-write; the
   caller's `tmpDir` as `/tmp`. Nothing else exists in the jail.
3. **Env: empty plus an allowlist.** `PATH`, `HOME` (a name only), `USER`,
   `LOGNAME`, `LANG`, `LC_*`, `TERM`, `TZ`, `DISPLAY`, plus what the caller
   passes; any name matching T-26b's secret pattern
   (`KEY|SECRET|TOKEN|PASSW|CREDENTIAL|DSN|COOKIE|AUTH|DATABASE_URL`, any
   case) is refused with an error. Model calls stay in the harness process, outside the jail.
4. **No network** for worker runs, always (an empty network namespace).
   Asking for `allowlist` or `open` with a filesystem policy is an error;
   T-05's cooperative allowlist proxy remains only for runs without a
   filesystem policy (none in production code).
5. **Copy in, copy out.** Unchanged: the harness copies the game into a fresh
   copy per attempt (no `.git`, so no path into the store) and freezes the
   worker's diff before any check runs; outputs (logs, builds, screenshots)
   land in the attempt folder and are read after the sweep. For worker runs
   the sweep keeps no link at all (game runs keep godotEnv()'s templates
   link), and a folder the run made unreadable is opened (or removed) and
   swept, so no link survives for a later copy-out to follow.
6. **Fail closed.** `workerIsolation()` says whether the launcher can isolate
   (mode `uid` or `userns`). `harness run` with real models refuses (exit 3,
   with the reason) when it cannot, and `--allow-unisolated` is ignored with
   `BP_WORKERS=real` or `NODE_ENV=production`. Fake runs still work. T-47
   calls the same function before starting real workers.

### Changes inside server/sandbox (T-26c's launcher)

Small and additive, agreed with the T-26c thread: kind `worker` (KINDS,
`DEFAULT_LIMITS.worker`, a `planRun` branch with explicit folders only and
`noNetwork` forced, `checkPlan` refusing a worker with a network); an
optional `tmp` plan field (a host folder mounted as `/tmp`, jail.sh spec
`tmp:<path>`; the supervisor refuses a tmp folder that is the command's own
folder); `/proc/sys` and `/proc/sysrq-trigger` read-only in every jail (as
confine.sh had; in userns mode a run could set its hostname); every host
must now allow that remount, or every kind fails closed (exit 70); `sweep()`
takes `keepLinks` and opens unreadable folders; the
supervisor lets kind `worker` run `BP_SANDBOX_WORKER_COMMANDS` (default
bash, python3) and bind read-only under `BP_SANDBOX_TOOL_ROOTS` (default
`/app/scripts/ci`, the Genex check folder), never writable.

## Alternatives

- **Give confine.sh an allowlist root of its own.** Two jails to keep in step;
  no uid separation in the image. Rejected for reuse.
- **bubblewrap (`bwrap`).** The same mechanism as a binary; not in the image,
  and T-26c's jail already does what we need with util-linux.

## Mechanisms without a cited source

- Bounded process-spawn test instead of an exponential fork bomb in the
  harness suite: the run shares the harness's uid in userns mode and the suite
  runs files in parallel; T-26c's serial suite covers the exponential bomb.

## Consequences

- Closes the T-26c follow-up "the harness's ProcessSandbox leaves the file
  system readable" and, for confined harness runs, T-05's host-socket gap
  (the root is an allowlist, and abstract sockets stay in the empty network
  namespace). `confine.sh` stays for the fallback path only.
- In the image, harness artifacts (`--out`) and worker copies must sit under
  the supervisor's allowed roots (`/tmp`, `/data`, ...); T-47 chooses them.
- A check needing a folder not in the toolchain list fails inside the jail;
  add it to `toolchain()` (read-only), never as writable.
