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
  [0020c](../decisions/0020c-restart-readiness.md),
  [0020d](../decisions/0020d-auto-reconnect.md).

## Reconnect (T-20d)

Friends never rejoin by hand after a world goes away: a crash and the game
host's crash restart, a restart path, or T-20c's rollback of a build that
listened and then died. The game client's `Net` autoload
(`games/_shared/net/net.gd`, synced to every kit) does it:

- **Room for a busy world (T-94).** Every Net peer, server and client,
  gets 2 MiB WebSocket buffers and 16384 queued packets (`_new_peer`), not
  Godot's 64 KiB: a browser that fell behind a big swarm overflowed them
  ("Buffer payload full! Dropping data.") and lost reliable messages.
- **Lost** means the connection closed without a goodbye, or 5 heartbeats
  in a row went unanswered (the client asks every 2 s; `_ping`/`_pong` on the
  Net autoload, counted only once the server has answered one). Misses are
  pings sent and not answered, not wall time: a client whose own frames
  stopped (a background tab, a locked phone) starts counting afresh. A
  deliberate `Net.leave()` is not lost, and neither is a connection the
  server ends on purpose: `Net.kick()`, a second connection for the same
  member (`replaced by a new connection`) and a server `leave()` send the
  goodbye RPC `_bye(reason)` first and close 0.3 s later (the server's peer
  is still polled meanwhile), so it arrives on its own. Without that goodbye, an old tab would reconnect and kick the new
  one back, over and over until the time limit. The old window then says
  "You are playing in another window" with a "Play here" button.
- **Backoff with jitter.** Tries wait half a step plus a random part of the
  other half (equal jitter), the step doubling 0.5, 1, 2, 4 s and then 8 s at
  most (`NetUtil.reconnect_delay`), for up to 60 s
  (`NetUtil.RECONNECT_LIMIT_S`; `--reconnect-limit=S` in tests only). A
  restart the world announced (Reload's `_restarting` calls
  `Net.expect_restart()`) starts with 8 tries on the first step (it is due
  back in seconds), then doubles as usual, so a restart that never comes
  back stays under the ticket route's limit (30 a minute per account).
  A loss just past the limit (the world had come back meanwhile) still
  gets one try.
  The backoff starts over only after 10 s connected (`Net.STABLE_S`), so a
  build that comes up and dies again keeps the same tries and limit.
- **A fresh ticket before every try**, from T-24e's sources (the party page
  over `postMessage` / BroadcastChannel `bp-ticket`, or `--ticket-from` on
  desktop). A source that gives nothing (the party page closed) skips that
  try: tickets are never reused where fresh ones are the rule (0024e). With
  no source at all (a native client with only its link), the ticket of the
  last connection that got in.
  An expired one is turned away by the /play proxy and the next try fetches
  again. The client reconnects to whatever the world runs now.
- **"Reconnect now" hint.** The party page watches its `game` message
  (`useWorldBackHint`, `app/web/party/src/lib/worldTickets.ts`): when the
  world runs again, or runs another version or restart count, it posts
  `{type: "bp-world-back", v: 1, party}` on the BroadcastChannel and to its
  own same-origin frames. Net then tries at once instead of waiting. No
  server change: the `game` message already goes out on every change.
- **Same member, same place.** The ticket carries the member id (T-24d), so
  the world restores the hero from its save or snapshot (T-24). Before a try,
  Net frees the nodes the old world spawned on this client
  (`MultiplayerSpawner.spawned`) and drops the old peer (swap, then close), so
  the new world's spawns start clean and no send reaches a half-closed peer.
- **Words.** Net's own banner (above Reload's overlay): "Reconnecting…", then
  "Back in the world" for 3 s. After the limit: "The world is down. Rejoin
  from the party" with a Rejoin button (a fresh 60 s of tries), and no more
  tries. `Net.status()` says `{phase, text, tries, reason}`; signals
  `reconnecting(attempt, wait_s)`, `reconnected(id)`, and
  `connection_failed("world down")` on giving up.
- **Followed the dying build.** A client that reaches a restart's new build
  while it runs, and has no copy of that build, used to stop on "a new version
  of this game is out". It now keeps reconnecting (`Net.reconnect()`), so it
  follows the world back after a rollback. A client that did move to the new
  build (desktop restart, `--reconnect`; web page, the `bp-reconnect`
  sessionStorage flag) joins in the same keep-trying mode.

## How to test it

- `make livereload-test` (real Godot: live patch, late joiner, crash
  restart, broken patch, restart to a build that never listens, restart to
  a build that listens then dies), `make live-world-test`.
- T-20d: in the "listens, then dies" test the friends come back on their own
  within 15 s of the rollback (same processes, same member ids, places and
  coins); the log line `T-20d: reached v5b while it ran: ...` names who
  followed the dying build first. `make gamehost-test` runs
  `server/gamehost/tests/godot/reconnect.test.ts` (mp-smoke world, real
  LocalGameHost and /play proxy): a killed world, an expired ticket on the
  retry, a kick, a deliberate leave, and a world that stays down (limit 8 s).
  Unit: `games/mp-smoke/tests/test_net_util.gd` (backoff schedule) and
  `app/web/tests/unit/worldTickets.test.tsx` (the world-back hint).
- T-54e (live test 2, Dec 19): a client whose swap ack came late stayed two
  patches behind for good while everyone else moved on. The real-Godot test
  "a friend the server lost track of (a late swap ack) still gets the next
  patch" makes the server forget Ben (driver command `{"forget": "Ben"}`)
  and checks the next patch reaches every view; it failed before the fix.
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
- T-20d: desktop clients have no party page, so no "reconnect now" hint:
  they wait out the backoff (8 s at most between tries).
- T-20d: close codes are not used: Godot's WebSocket multiplayer peer drops
  the server peer before a client could read its close code.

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
- T-20d backoff: exponential backoff with "equal jitter", AWS Architecture
  Blog, [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/).
- T-20d reconnect loop: the Colyseus client's `reconnect()` (rejoin the same
  room as the same session, within a window) and Socket.IO's `Manager`
  (`reconnectionDelay`, `reconnectionDelayMax`, `randomizationFactor`, a
  limit; a deliberate `disconnect()` never reconnects; the server's
  `io server disconnect` reason does not either), [Socket.IO client options](https://socket.io/docs/v4/client-options/#reconnection).
- T-20d "reconnect now" hint: Discord's gateway op 7 Reconnect (the server
  tells the client to reconnect and resume), [Discord gateway opcodes](https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway-gateway-opcodes).
- T-20d heartbeat: Discord's gateway heartbeat (a missed ACK means a zombied
  connection: close and reconnect).
- T-20d: the open item in docs/progress/T-20c.md and the T-32b gap.
