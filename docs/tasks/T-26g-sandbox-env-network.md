# T-26g: close the sandbox's env and network holes (HIGH, small)

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-26g.

- Allowed protected paths: Dockerfile, docker-compose.yml, deploy/
- Start: now (Dec 18). Runs alongside: T-47 (real workers run on this sandbox), T-26f.
- Source: read-only spot-check of PR 87/88 (T-26c, T-26e), Dec 18 06:00 UTC: 2 HIGH, 3 MED, 5 LOW.
- PR title: starts with "T-26g: ".

## Problem

The worker jail held against every escape tried from inside it, but:

- **H1.** The root supervisor (uid mode) and the app (userns mode) start `unshare` and `jail.sh` with the run's own env. `BASH_ENV`, `LD_PRELOAD` and `PATH` then run code, or pick binaries, as root before the jail exists (`supervisor.ts` `safeEnv`, `run.ts` `LocalRun`).
- **H2.** Game servers keep the host network: AI-written game code can reach the app on loopback, the metrics port and Fly's private network.
- **M1.** "Refuse real workers without isolation" lives only in `harness/cli.ts`; the gates and e2e CLIs pass `--allow-unisolated` straight through.
- **M2.** The sweep keeps any link named `.local/share/godot/export_templates`, wherever it points, for every kind but `worker`.

## Files you own

- `server/sandbox/` (core, jail.sh, run, supervisor, tests)
- `server/harness/src/sandbox.ts` (the refusal) and its tests
- `Dockerfile`, `docker-compose.yml`, `deploy/isolation-check.sh`
- docs: `docs/features/game-isolation.md`, `docs/decisions/0026g-sandbox-env-network.md`, `docs/progress/T-26g.md`

Stay off: the harness's worker wiring and party tools (T-47), `server/engines` (T-26f).

## Do

1. **H1:** `unshare` and `jail.sh` start with a fixed env (`PATH=/usr/sbin:/usr/bin:/sbin:/bin`). The run's env travels as `BP_RUNENV_<NAME>` variables, which no shell or loader reads, and jail.sh applies it with `env -i` only after the uid drop, as the last step before the command. Names must be plain shell names; `BASH_ENV`, `ENV`, `LD_*`, `GCONV_PATH`, `SHELLOPTS`, `BASHOPTS` and `PS4` are refused for every run.
2. **H2:** the supervisor, at start, adds iptables and ip6tables OUTPUT rules that reject new outbound connections from the sandbox uids. Replies to the app's own connections still flow. If it cannot, runs that have a network (game servers) are refused in production.
3. **M1:** `runSandboxed` throws when a filesystem-confined run cannot be isolated and real workers are asked for (`BP_WORKERS=real` or production), whatever `requireIsolation` says.
4. **M2:** the sweep keeps the template link only for `export` and `import` runs, and only when it points at the real templates folder.
5. Turn the spot-check's probes P1-P3 into regression tests. P4 (16 escapes from inside a worker jail) stays covered by the existing jail tests.
6. List M3 (disk quota, tmpfs memory) and L1-L5 as open items in `docs/progress/T-26g.md`.

## Tests

- `server/sandbox/tests/env.test.ts`: the spawn env of `unshare` holds only `PATH` and `BP_RUNENV_*` (both modes); refused names throw; in userns mode, a `BASH_ENV` marker never runs and the command still sees its env (P1).
- `server/sandbox/tests/plan.test.ts`: sweep keeps the template link only when it points at the templates folder and never for `server` (P3).
- `server/harness/tests/`: `runSandboxed` refuses an unisolated filesystem run under `BP_WORKERS=real` even without `requireIsolation`.
- `deploy/isolation-check.sh` (image job, uid mode): a supervisor run with `BASH_ENV` is refused (P2), and a game-server run cannot open a TCP connection to the app's port (H2).

## Done when

- `ci` and the `docs` job are green.
- `docs/features/game-isolation.md` and decision 0026g are written, with links in sorted position.
- `docs/progress/T-26g.md` marks T-26g done and lists the open items.
