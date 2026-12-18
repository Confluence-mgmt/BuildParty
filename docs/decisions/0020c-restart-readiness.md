# 0020c: A restart counts only when the world is truly back

Status: accepted (T-20c). Builds on 0020 (hot reload) and 0020b (wiring).

## Context

T-20's restart path returned ok when its wait timed out but the game host
said `running`, and committed the new base. The host says `running` as soon
as the port accepts one connection, so a build that listens and dies a
second later was committed and announced live; the merge queue settled it
`live`, and the Director offered the losing lane a rework, on a broken world
(spot-check PR 89 / PR 91, Gap D).

## Decision

- **Ready** means: host `running`, no crash restart since this start (its
  `restarts` is 0), the build's Reload status reports the new base, and it
  wrote `restored.json`. Not by `restartTimeoutMs` (30 s): failed.
- **Settled** means: ready and still healthy for `restartSettleMs`, default
  3 s, an option of `LiveReloadOptions`. Any exit, crash restart, base
  change or a status file that stops changing for 2 s fails the restart.
- Failed restarts return `ok: false` with the reason, start the previous
  base from the same snapshot (T-20's rollback) and commit nothing.
- Players who are not back when the timeout ends make the restart `lagging`,
  not failed: one sleeping phone must not roll a healthy build back.

## Numbers and why

- **3 s settle.** Kubernetes `minReadySeconds` idea. The failures this is for
  (a bad `_ready` in a scene, a crash on an early tick) show inside the
  first second; 3 s is a few seconds of real play, and a restart already
  takes about 4 s, so it costs little. Not measured beyond that: if a later
  failure shows up later, raise it in config.
- **2 s stale status.** The Reload addon writes `status.json` every 0.25 s,
  so 2 s is 8 missed writes: a hung main loop, not a slow frame.
- **Crash restart = failed.** No source; justification: our own start is the
  only one that resets `restarts`, so any restart since means the new build
  died at least once.
- **10 closing-peer lines per ended connection (test only).** Godot logs
  one `ready_state != STATE_OPEN` line per sync or RPC frame sent to a peer
  whose close is in flight, until the next poll removes it. At 60 frames a
  second, 10 lines is about 160 ms of close time per peer, several times
  what a close takes even on a loaded runner (19 runs here: 0 to 4 lines
  per whole suite). Ended connections are `Net: ... dropped` and
  `refused peer` (server-side closes; the lines come after) and
  `Net: player N left` (client-side closes, e.g. a client leaving to follow
  a restart; the lines come just before, from the sends that notice it).
  The spot-check expected only the first two, but in 19 runs the suite
  never logged one: every closing-peer line came from a client leaving.
  A line with no such event within 40 log lines fails, so a peer stuck open
  still turns the test red.

## Not decided here

- A "reverted" settle that reopens a decision after a later crash.
- Clients that followed the dying build to its base (games/_shared/reload).
