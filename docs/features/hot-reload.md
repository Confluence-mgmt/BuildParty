# Hot reload

## What it does

A merged change goes into the running world without anyone leaving: a live
patch for scenes, scripts and resources, or a fast restart with the world
snapshot for engine-level changes. A broken patch is rolled back.

## How it works

- `server/livereload/src/`: `classify.ts` (live patch or restart:
  `project.godot`, export presets, autoloads, `class_name` changes restart),
  `pack.ts` (`.pck` from `godot --export-pack` plus an undo pack),
  `livereload.ts` (one reload at a time per party, notices and status lines).
- In the game: `Reload` autoload `games/_shared/reload/` (download plus
  SHA-256, in-place reload, re-instance with `set_state()`, catch-up for late
  joiners, "world updating..." overlay).
- Party wiring `server/app/src/live.ts` (`LiveWorlds`; `BP_HOT_RELOAD=off`
  turns it off), members-only `GET /patches/:party/:file`
  (`server/app/src/patch.ts`).
- **When a restart counts as back (T-20c).** A restart is ok, and its new
  base committed, only when the new build is truly back: (1) **ready**: the
  host says running with no crash restart since this start, the build's own
  Reload status (`status.json`) reports the new base, and it restored the
  snapshot (`restored.json`); (2) **settled**: it stays that way for
  `restartSettleMs` (default 3 s): no exit, no crash restart, same base, and
  its status file keeps changing (stale for 2 s = stopped answering). A host
  that merely says "running" is not enough. Anything else is `ok: false` with
  the reason, the previous base starts again from the same snapshot, and
  nothing is committed, so the merge queue settles the change `failed`: no
  live announcement, no rework offer to the losing lane. Players who were in
  and are not back by `restartTimeoutMs` are `lagging` (they reconnect); they
  never fail a healthy build.
- Decisions: [0020](../decisions/0020-hot-reload.md),
  [0020b](../decisions/0020b-live-wiring.md),
  [0020c](../decisions/0020c-restart-readiness.md).

## How to test it

- `make livereload-test` (real Godot: live patch, late joiner, crash
  restart, broken patch, restart to a build that never listens, restart to
  a build that listens then dies), `make live-world-test`.
- `server/livereload/tests/restart.test.ts` (no Godot, about 10 s): a mocked
  host that says running while the readiness probe never answers, a build
  that dies or hangs inside the settle window, a healthy build, a player who
  never comes back (lagging, still ok), and the real merge queue plus
  Director with LiveReload as its live target (a kept change whose restart
  dies settles `failed`, never `live`).
- The "listens, then dies" build is `server/livereload/tests/godot/fixtures/listens_then_dies.gd`,
  registered as an autoload: the world server quits about 1 s after it
  listens (the old `quit(3)` style). The test asserts the host saw it
  running, the restart is not ok and the world is back on the previous base.
  Client 502 handshakes, sends to closing connections and an unconfirmed
  first RPC are allowed in the client logs only for that test's byte range.
- The log check budgets Godot's `ready_state != STATE_OPEN` lines per
  ended connection: each `Net: ... dropped`, `refused peer` or
  `player N left` line in the server log allows 10 within 40 lines of it; a
  closing-peer line with no ended connection near it fails.
- The crashing build in that suite must die before the main scene's
  `_ready` runs, where the kit's world starts listening (`OS.kill` on its
  own pid in an autoload's `_ready`; in Godot 4.6 autoloads are ready after
  the main scene entered the tree but before its `_ready`). A
  `get_tree().quit()` there still runs the first frame, the world listens for
  a moment, the host can call it running, and a reconnecting client logs a
  502 handshake: the CI flake T-15d fixed. To shake out timing flakes, run
  the suite with a few busy loops (`while :; do :; done &`) beside it.

## Limits

- One reload at a time per party; a restart drops clients for a few seconds.
- Every restart takes the settle window (3 s) longer before it is announced.
- A build that dies after the restart counted as back (settled, and every
  player who was in is back or `restartTimeoutMs` ended) is the game host's
  crash restart (`maxRestarts`, then "crashed"), not a failed reload: the
  change stays live.
- Clients that reached the dying build while it ran follow it to its base and
  are stranded after the rollback (the "new version, restart it" overlay, or
  no reconnect): a `games/_shared/reload` follow-up (docs/progress/T-20c.md).

## Borrowed from

- Godot resource packs (`ProjectSettings.load_resource_pack`).
- T-20c readiness: Kubernetes readiness probes plus `minReadySeconds` (a pod
  counts as available only after it has stayed ready for a while):
  [Deployment `minReadySeconds`](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#min-ready-seconds).
- T-20c rollback on a failed health check: Fly.io deploys (a machine that
  fails its checks rolls the deploy back), Nomad's `update` stanza
  (`min_healthy_time`, `healthy_deadline`, `auto_revert`) and Argo Rollouts
  (abort and roll back on a failed analysis).
- The gap itself: spot-check of PR 89 and PR 91 (Gap D, Gap E, "sends to
  closing peers").
